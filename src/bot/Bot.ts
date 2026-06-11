import * as RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Ball } from '../ball/Ball';
import { computeShot } from '../ball/shotMath';
import { solveShot } from '../ball/shotSolver';
import type { Vec3 } from '../ball/shotSolver';
import { CONFIG } from '../config';
import { HUD_STATE } from '../engine/hudState';
import type { ActorId, EngineContext, GameSystem } from '../engine/types';
import type { PlayerController } from '../player/PlayerController';
import { BotBody } from './BotBody';

const DEG2RAD = Math.PI / 180;

type BotState =
  | 'GET_OPEN' // jog to a spot, idle there
  | 'CALL' // hand up, asking for the ball
  | 'CHASE' // rebound: run to the (predicted) loose ball
  | 'DECIDE' // holding the ball, thinking
  | 'DRIVE' // holding the ball, moving into shooting range
  | 'WINDUP_SHOOT'
  | 'WINDUP_PASS';

/**
 * The friendly bot: kinematic capsule + procedural BotBody visuals + FSM.
 * Uses the same shot pipeline (computeShot) and the same pass/catch ideas as
 * the player — its skill is a make-probability table that synthesizes the
 * meter error e. Written against an Actor-ish shape so defenders later are
 * more FSM states, not a rewrite.
 */
export class Bot implements GameSystem {
  private ctx!: EngineContext;
  private body!: RAPIER.RigidBody;
  private visual!: BotBody;
  /** Interpolation target at the capsule center; visual hangs below it. */
  private readonly root = new THREE.Group();

  private state: BotState = 'GET_OPEN';
  private readonly spot = new THREE.Vector3();
  private readonly vel = new THREE.Vector3();
  private readonly prevPos = new THREE.Vector3();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private playerHoldTime = 0;
  private decideTimer = 0;
  private windupTimer = 0;
  private speedH = 0;
  private facing = Math.PI; // toward the player side at spawn
  private facingTarget = Math.PI;
  private readonly holdStart = new THREE.Vector3();
  private grabGuard = 0; // brief pause after losing the ball
  private lastReleaseKind: 'shot' | 'pass' | null = null;
  private active = true;
  private opponents: ActorId[] = [];

  constructor(
    private readonly player: PlayerController,
    private readonly ball: Ball,
    readonly id: ActorId = 'bot',
  ) {}

  /** Inactive bots hide and skip all gameplay (mode roster control). */
  setActive(active: boolean): void {
    this.active = active;
    this.root.visible = active;
  }

  get isActive(): boolean {
    return this.active;
  }

  /** 2v2: when any of these holds the ball, the bot drops into defense. */
  setOpponents(ids: ActorId[]): void {
    this.opponents = ids;
  }

  /** Mode (re)start: teleport home, clear FSM state. */
  reset(): void {
    const b = CONFIG.bot;
    const centerY = b.capsuleHalfHeight + b.capsuleRadius;
    this.body.setNextKinematicTranslation({ x: b.spawn.x, y: centerY, z: b.spawn.z });
    this.prevPos.set(b.spawn.x, centerY, b.spawn.z);
    this.spot.set(b.spawn.x, 0, b.spawn.z);
    this.state = 'GET_OPEN';
    this.playerHoldTime = 0;
    this.grabGuard = 0;
    this.lastReleaseKind = null;
    this.speedH = 0;
    this.visual.setPose('idle');
  }

  // ---- PassTarget interface (player's E-pass aims here) ----
  chestPosition(out: THREE.Vector3): THREE.Vector3 {
    const t = this.body.translation();
    return out.set(t.x, this.feetY(t.y) + CONFIG.bot.chestHeight, t.z);
  }

  velocity(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.vel);
  }

  init(ctx: EngineContext): void {
    this.ctx = ctx;
    const b = CONFIG.bot;
    const centerY = b.capsuleHalfHeight + b.capsuleRadius;

    this.body = ctx.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
        b.spawn.x,
        centerY,
        b.spawn.z,
      ),
    );
    const collider = ctx.world.createCollider(
      RAPIER.ColliderDesc.capsule(b.capsuleHalfHeight, b.capsuleRadius).setFriction(
        b.colliderFriction,
      ),
      this.body,
    );
    ctx.physics.tag(collider, 'body');

    this.visual = new BotBody();
    this.visual.group.position.y = -centerY; // group origin is the feet
    this.root.add(this.visual.group);
    ctx.scene.add(this.root);
    ctx.physics.register(this.body, this.root);

    this.spot.set(b.spawn.x, 0, b.spawn.z);
    this.prevPos.set(b.spawn.x, centerY, b.spawn.z);

    ctx.events.on('shot:missed', () => this.considerRebound());
    ctx.events.on('ball:released', (p) => {
      this.lastReleaseKind = p.kind;
    });
  }

  fixedUpdate(dt: number): void {
    if (!this.active) return;
    const b = CONFIG.bot;
    const t = this.body.translation();
    this.vel.set((t.x - this.prevPos.x) / dt, 0, (t.z - this.prevPos.z) / dt);
    this.prevPos.set(t.x, t.y, t.z);
    if (this.grabGuard > 0) this.grabGuard -= dt;

    this.playerHoldTime = this.ball.holder === 'player' ? this.playerHoldTime + dt : 0;

    // Facing integrates on the fixed step: held-ball placement and launch
    // origins derive from it, so it must not depend on display refresh.
    let dFace = this.facingTarget - this.facing;
    dFace = Math.atan2(Math.sin(dFace), Math.cos(dFace));
    this.facing += dFace * Math.min(1, dt * b.faceLerpRate);

    // Assisted catch — passes only. Catching a live shot would both steal it
    // and make Hoop score it as a miss for the shooter.
    if (
      this.ball.holder !== this.id &&
      this.ball.state === 'IN_FLIGHT' &&
      this.lastReleaseKind === 'pass' &&
      this.grabGuard <= 0
    ) {
      this.chestPosition(this.tmpA);
      if (this.ball.position().distanceTo(this.tmpA) <= b.catchRadius && this.ball.tryGrab(this.id)) {
        this.enterDecide();
      }
    }

    // Stale-possession recovery must run before any override path.
    if (
      (this.state === 'DECIDE' ||
        this.state === 'DRIVE' ||
        this.state === 'WINDUP_SHOOT' ||
        this.state === 'WINDUP_PASS') &&
      this.ball.holder !== this.id
    ) {
      this.pickNewSpot();
      this.state = 'GET_OPEN';
      if (HUD_STATE.possession === this.id) HUD_STATE.possession = null;
    }

    // 2v2: an opponent has the ball — drop everything and defend.
    const holderNow = this.ball.holder;
    if (holderNow !== null && this.opponents.includes(holderNow)) {
      this.defendTick(t, dt);
      return;
    }

    switch (this.state) {
      case 'GET_OPEN': {
        const arrived = this.moveToward(t, this.spot.x, this.spot.z, dt);
        this.visual.setPose(arrived ? 'idle' : 'jog');
        if (arrived) this.faceToward(this.playerX(), this.playerZ(), t);
        if (this.playerHoldTime >= b.callDelaySec) {
          this.state = 'CALL';
          this.speedH = 0;
          this.visual.setPose('call');
          this.ctx.events.emit('bot:callForBall', {});
          break;
        }
        // A loose ball clearly nearer to the bot (errant pass, stray bounce)
        // is worth collecting even without a shot:missed trigger.
        if (this.ball.state === 'FREE' && this.ball.holder === null) {
          const bp = this.ball.position();
          const pp = this.player.physicsPosition(this.tmpB);
          const botDist = Math.hypot(bp.x - t.x, bp.z - t.z);
          const playerDist = Math.hypot(bp.x - pp.x, bp.z - pp.z);
          if (botDist + b.chaseBias < playerDist) this.state = 'CHASE';
        }
        break;
      }
      case 'CALL': {
        this.faceToward(this.playerX(), this.playerZ(), t);
        if (this.ball.holder !== 'player') {
          // Ball is in the air (pass or shot) or loose; catch logic / rebound
          // handling takes it from here.
          this.state = 'GET_OPEN';
          this.visual.setPose('idle');
        }
        break;
      }
      case 'CHASE': {
        if (this.ball.holder === 'player') {
          this.pickNewSpot();
          this.state = 'GET_OPEN';
          break;
        }
        const dest = this.chaseDest();
        this.moveToward(t, dest.x, dest.z, dt);
        this.visual.setPose('jog');
        if (this.ball.state === 'FREE') {
          const bp = this.ball.position();
          if (Math.hypot(bp.x - t.x, bp.z - t.z) <= b.grabRadius && this.ball.tryGrab(this.id)) {
            this.enterDecide();
          }
        }
        break;
      }
      case 'DECIDE': {
        this.holdBallAtChest(t, 1);
        this.faceToward(0, CONFIG.hoop.rimCenterZ, t);
        this.decideTimer -= dt;
        if (this.decideTimer <= 0) this.decide(t);
        break;
      }
      case 'DRIVE': {
        this.holdBallAtChest(t, 1);
        this.visual.setPose('hold');
        if (this.moveToward(t, this.spot.x, this.spot.z, dt)) this.decide(t);
        break;
      }
      case 'WINDUP_SHOOT': {
        // Keep squaring up — the ball lift follows facing, and launching off
        // a stale heading is what makes the shot path look wrong.
        this.faceToward(0, CONFIG.hoop.rimCenterZ, t);
        this.windupTimer -= dt;
        const k = 1 - Math.max(0, this.windupTimer / b.shootWindupSec);
        this.liftBallForShot(t, k);
        if (this.windupTimer <= 0) this.shoot(t);
        break;
      }
      case 'WINDUP_PASS': {
        this.windupTimer -= dt;
        this.holdBallAtChest(t, 1);
        this.faceToward(this.playerX(), this.playerZ(), t);
        if (this.windupTimer <= 0) this.passBack(t);
        break;
      }
    }

  }

  /** Help defense: hold the ball→rim line, like the dedicated defender. */
  private defendTick(t: RAPIER.Vector3, dt: number): void {
    const bp = this.ball.position();
    const rimZ = CONFIG.hoop.rimCenterZ;
    let gx = -bp.x;
    let gz = rimZ - bp.z;
    const gd = Math.hypot(gx, gz) || 1;
    gx /= gd;
    gz /= gd;
    const c = CONFIG.court;
    const tx = clamp(bp.x + gx * CONFIG.defender.guardOffset, -c.width / 2 + 0.5, c.width / 2 - 0.5);
    const tz = clamp(bp.z + gz * CONFIG.defender.guardOffset, CONFIG.defender.minGuardZ, c.length - 0.5);
    const arrived = this.moveToward(t, tx, tz, dt);
    this.visual.setPose(arrived ? 'idle' : 'jog');
    this.faceToward(bp.x, bp.z, t);
  }

  update(dt: number, _alpha: number): void {
    // Visual only: facing itself integrates in fixedUpdate (it feeds launch
    // origins); the kinematic body keeps identity rotation and the visual
    // child carries the heading.
    this.visual.group.rotation.y = this.facing;
    this.visual.update(dt, this.speedH);
  }

  // ---- FSM helpers ----

  private enterDecide(): void {
    this.state = 'DECIDE';
    this.decideTimer = CONFIG.bot.decideDelaySec;
    this.speedH = 0;
    this.visual.setPose('hold');
    HUD_STATE.possession = this.id;
    this.holdStart.copy(this.ball.position());
  }

  /**
   * Positional decision, not a coin flip: pass back only when the player is
   * meaningfully closer to the rim; shoot only from a legal shooting spot
   * (in front of the board, in range, with room for an arc); otherwise
   * drive to the nearest spot and re-decide there.
   */
  private decide(t: RAPIER.Vector3): void {
    const b = CONFIG.bot;
    const rimZ = CONFIG.hoop.rimCenterZ;
    const dBot = Math.hypot(t.x, t.z - rimZ);
    const pp = this.player.physicsPosition(this.tmpB);
    const dPlayer = Math.hypot(pp.x, pp.z - rimZ);

    if (dPlayer + b.passBias < dBot) {
      this.state = 'WINDUP_PASS';
      this.windupTimer = b.passWindupSec;
      this.visual.setPose('hold');
      return;
    }
    // A shot from behind the board targets straight through it; a shot from
    // under the rim has no ballistic solution. Both must drive out first.
    const canShoot = dBot <= b.shootMaxDist && dBot >= b.minShootDist && t.z >= b.minShootZ;
    if (canShoot) {
      this.state = 'WINDUP_SHOOT';
      this.windupTimer = b.shootWindupSec;
      this.visual.setPose('shoot');
      this.faceToward(0, rimZ, t);
      return;
    }
    // All configured spots are legal shooting positions; head to the nearest.
    let best = CONFIG.bot.spots[0]!;
    let bestD = Infinity;
    for (const s of CONFIG.bot.spots) {
      const d = Math.hypot(s.x - t.x, s.z - t.z);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    this.spot.set(best.x, 0, best.z);
    this.state = 'DRIVE';
  }

  private shoot(t: RAPIER.Vector3): void {
    const b = CONFIG.bot;
    // Solve at the ball's actual position (the windup left it near the head);
    // solving anywhere else breaks the e=0 guaranteed make.
    const bp = this.ball.position();
    const release: Vec3 = { x: bp.x, y: bp.y, z: bp.z };
    const dRim = Math.hypot(t.x, t.z - CONFIG.hoop.rimCenterZ);
    const dN = Math.min(1, dRim / CONFIG.court.threePointRadius);
    const pMake = b.makeProbNear + (b.makeProbFar - b.makeProbNear) * dN;
    const e =
      Math.random() < pMake
        ? 0
        : (Math.random() < 0.5 ? -1 : 1) *
          (b.missErrorMin + Math.random() * (b.missErrorMax - b.missErrorMin));

    const shot = computeShot(release, e);
    this.ball.launch(shot.velocity, shot.spin, 'shot', this.id, shot.flightTime, {
      x: t.x,
      y: this.feetY(t.y),
      z: t.z,
    });
    this.afterRelease();
  }

  private passBack(t: RAPIER.Vector3): void {
    const p = CONFIG.pass;
    const P = this.ball.position();
    const chest = this.player.physicsPosition(this.tmpA);
    chest.y += p.receiverChestOffset;

    let sol = this.solvePass(P, { x: chest.x, y: chest.y, z: chest.z });
    if (sol.flightTime > 0) {
      const v = this.player.linearVelocity(this.tmpB);
      const lead = sol.flightTime * p.leadFactor;
      sol = this.solvePass(P, { x: chest.x + v.x * lead, y: chest.y, z: chest.z + v.z * lead });
    }
    const dx = chest.x - t.x;
    const dz = chest.z - t.z;
    const d = Math.hypot(dx, dz) || 1;
    const vel =
      sol.velocity.x === 0 && sol.velocity.y === 0 && sol.velocity.z === 0
        ? { x: (dx / d) * p.fallbackSpeed, y: p.fallbackUp, z: (dz / d) * p.fallbackSpeed }
        : sol.velocity;

    this.ball.launch(
      vel,
      { x: -(dz / d) * p.backspinRadPerSec, y: 0, z: (dx / d) * p.backspinRadPerSec },
      'pass',
      this.id,
      sol.flightTime,
    );
    this.ctx.events.emit('pass:incoming', { target: 'player', eta: sol.flightTime });
    this.afterRelease();
  }

  private afterRelease(): void {
    HUD_STATE.possession = null;
    this.grabGuard = CONFIG.bot.grabGuardSec; // don't instantly re-catch own release
    this.pickNewSpot();
    this.state = 'GET_OPEN';
    this.visual.setPose('jog');
  }

  private considerRebound(): void {
    const bp = this.ball.position();
    const t = this.body.translation();
    const pp = this.player.physicsPosition(this.tmpA);
    const botDist = Math.hypot(bp.x - t.x, bp.z - t.z);
    const playerDist = Math.hypot(bp.x - pp.x, bp.z - pp.z);
    if (botDist <= playerDist) this.state = 'CHASE';
  }

  /** Chase the ball where it is (FREE) or where it will land (IN_FLIGHT). */
  private chaseDest(): { x: number; z: number } {
    const bp = this.ball.position();
    if (this.ball.state !== 'IN_FLIGHT') return { x: bp.x, z: bp.z };
    const v = this.ball.velocity();
    const g = 9.81 * CONFIG.physics.gravityScale;
    const h = Math.max(0, bp.y - CONFIG.ball.radius);
    const tLand = (v.y + Math.sqrt(v.y * v.y + 2 * g * h)) / g;
    const c = CONFIG.court;
    return {
      x: clamp(bp.x + v.x * tLand, -c.width / 2, c.width / 2),
      z: clamp(bp.z + v.z * tLand, 0, c.length),
    };
  }

  // ---- movement / ball placement ----

  /** Kinematic steering; returns true when arrived. Stops short of the player. */
  private moveToward(t: RAPIER.Vector3, x: number, z: number, dt: number): boolean {
    const b = CONFIG.bot;
    const dx = x - t.x;
    const dz = z - t.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= b.arriveRadius) {
      this.speedH = 0;
      return true;
    }
    const step = Math.min(b.jogSpeed * dt, dist);
    const nx = t.x + (dx / dist) * step;
    const nz = t.z + (dz / dist) * step;

    const pp = this.player.physicsPosition(this.tmpB);
    if (Math.hypot(nx - pp.x, nz - pp.z) < b.keepDistance) {
      this.speedH = 0;
      return true; // close enough — treat as arrived rather than shoving
    }

    const wasStill = this.speedH < 0.1;
    this.body.setNextKinematicTranslation({ x: nx, y: t.y, z: nz });
    this.speedH = step / dt;
    // Heading for forward = (−sinθ, −cosθ): θ = atan2(−dx, −dz).
    this.facingTarget = Math.atan2(-dx, -dz);
    // Starting to run from a standstill snaps the heading — easing through a
    // 180° turn while already moving reads as moonwalking.
    if (wasStill) this.facing = this.facingTarget;
    return false;
  }

  private holdBallAtChest(t: RAPIER.Vector3, _k: number): void {
    if (this.ball.holder !== this.id) return;
    const b = CONFIG.bot;
    const fx = -Math.sin(this.facing);
    const fz = -Math.cos(this.facing);
    this.ball.setHeldTransform({
      x: t.x + fx * b.holdForward,
      y: this.feetY(t.y) + b.chestHeight,
      z: t.z + fz * b.holdForward,
    });
  }

  /** During shot windup the ball rises from chest to the release point. */
  private liftBallForShot(t: RAPIER.Vector3, k: number): void {
    if (this.ball.holder !== this.id) return;
    const b = CONFIG.bot;
    const fx = -Math.sin(this.facing);
    const fz = -Math.cos(this.facing);
    const y0 = this.feetY(t.y) + b.chestHeight;
    const y1 = this.feetY(t.y) + b.shootReleaseHeight;
    const s = smoothstep(k);
    const fwd = b.holdForward - b.shootPullback * s;
    this.ball.setHeldTransform({
      x: t.x + fx * fwd,
      y: y0 + (y1 - y0) * s,
      z: t.z + fz * fwd,
    });
  }

  private pickNewSpot(): void {
    const spots = CONFIG.bot.spots;
    const i = Math.floor(Math.random() * spots.length);
    const s = spots[i] ?? spots[0]!;
    this.spot.set(s.x, 0, s.z);
  }

  private faceToward(x: number, z: number, t: RAPIER.Vector3): void {
    this.facingTarget = Math.atan2(-(x - t.x), -(z - t.z));
  }

  private solvePass(from: THREE.Vector3, to: Vec3) {
    const p = CONFIG.pass;
    const d = Math.hypot(to.x - from.x, to.z - from.z);
    const angle = (d > p.lobDistance ? p.lobAngleDeg : p.chestAngleDeg) * DEG2RAD;
    return solveShot({ x: from.x, y: from.y, z: from.z }, to, angle, 9.81 * CONFIG.physics.gravityScale, {
      maxAngleRad: CONFIG.shot.maxLaunchAngleDeg * DEG2RAD,
    });
  }

  private feetY(centerY: number): number {
    return centerY - (CONFIG.bot.capsuleHalfHeight + CONFIG.bot.capsuleRadius);
  }

  private playerX(): number {
    return this.player.physicsPosition(this.tmpB).x;
  }

  private playerZ(): number {
    return this.tmpB.z; // set by playerX immediately before
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}
