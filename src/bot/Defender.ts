import * as RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Ball } from '../ball/Ball';
import { computeShot } from '../ball/shotMath';
import type { Vec3 } from '../ball/shotSolver';
import { CONFIG } from '../config';
import type { ActorId, EngineContext, GameSystem } from '../engine/types';
import type { PlayerController } from '../player/PlayerController';
import type { Bot } from './Bot';
import { BotBody } from './BotBody';

export type DefenderRole = 'defense' | 'offense' | 'support';
type OffensePhase = 'FETCH' | 'ATTACK' | 'WINDUP';

/**
 * Defensive AI: ball-aware, not man-glued. It always positions on the line
 * from the BALL to the rim, guardOffset behind the ball — whoever is
 * attacking with it (player, teammate bot, a pass in flight, a loose ball).
 * It closes out and raises a hand on any nearby ball holder; the contest
 * level feeds Shooting and shrinks the meter windows when the holder is the
 * player. It plays no offense (M10 match rules give it the ball legally);
 * its capsule blocks drives and deflects passes physically.
 */
export class Defender implements GameSystem {
  private body!: RAPIER.RigidBody;
  private visual!: BotBody;
  private readonly root = new THREE.Group();

  private active = false;
  private speedH = 0;
  private facing = 0;
  private facingTarget = 0;
  private contest = 0; // 0..1, smoothed on the fixed step
  private role: DefenderRole = 'defense';
  private competitive = false;
  private offPhase: OffensePhase = 'FETCH';
  private readonly attackSpot = new THREE.Vector3();
  private blockTimer = 0;
  private windupTimer = 0;
  private pokeTimer = 0;
  private pokeFlash = 0;
  private readonly tmpPlayer = new THREE.Vector3();
  private readonly tmpMate = new THREE.Vector3();

  constructor(
    private readonly player: PlayerController,
    private readonly teammate: Bot,
    private readonly ball: Ball,
    readonly id: ActorId = 'def1',
    /** Who this defender marks when off-ball (2v2 assigns one per attacker). */
    private readonly markId: ActorId = 'player',
  ) {}

  private markPosition(out: THREE.Vector3): THREE.Vector3 {
    return this.markId === 'player'
      ? this.player.physicsPosition(out)
      : this.teammate.chestPosition(out);
  }

  /** 0 = uncontested, 1 = fully closed out. Shooting multiplies its windows. */
  contestLevel(): number {
    return this.active ? this.contest : 0;
  }

  setActive(active: boolean): void {
    this.active = active;
    this.root.visible = active;
  }

  /** Match rules flip this on possession changes. */
  setRole(role: DefenderRole): void {
    if (this.role === role) return;
    this.role = role;
    this.blockTimer = 0;
    this.contest = 0;
    this.visual.setPose('idle');
    // Role can flip mid-grab (we just won a rebound): go straight to attack.
    if (role === 'offense' && this.ball.holder === this.id) {
      this.pickAttackSpot();
      this.offPhase = 'ATTACK';
    } else {
      this.offPhase = 'FETCH';
    }
    // Support (2v2, our other defender carries): space to a far spot.
    if (role === 'support') this.pickAttackSpot();
  }

  /** Match modes only: fight for loose balls while on defense (rebounds).
   *  Sandbox keeps this off so practice balls are never stolen. */
  setCompetitive(competitive: boolean): void {
    this.competitive = competitive;
  }

  reset(): void {
    const d = CONFIG.defender;
    const centerY = CONFIG.bot.capsuleHalfHeight + CONFIG.bot.capsuleRadius;
    this.body.setNextKinematicTranslation({ x: d.spawn.x, y: centerY, z: d.spawn.z });
    this.contest = 0;
    this.speedH = 0;
    this.visual.setPose('idle');
  }

  init(ctx: EngineContext): void {
    const b = CONFIG.bot;
    const d = CONFIG.defender;
    const centerY = b.capsuleHalfHeight + b.capsuleRadius;

    this.body = ctx.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(d.spawn.x, centerY, d.spawn.z),
    );
    const collider = ctx.world.createCollider(
      RAPIER.ColliderDesc.capsule(b.capsuleHalfHeight, b.capsuleRadius).setFriction(
        b.colliderFriction,
      ),
      this.body,
    );
    ctx.physics.tag(collider, 'body');

    this.visual = new BotBody(d.jerseyColor);
    this.visual.group.position.y = -centerY;
    this.root.add(this.visual.group);
    ctx.scene.add(this.root);
    ctx.physics.register(this.body, this.root);

    this.root.visible = this.active;
  }

  fixedUpdate(dt: number): void {
    if (!this.active) return;
    const t = this.body.translation();

    if (this.role === 'defense') this.defenseTick(t, dt);
    else if (this.role === 'offense') this.offenseTick(t, dt);
    else this.supportTick(t, dt);

    // Facing integrates on the fixed step (it feeds held-ball placement).
    let dFace = this.facingTarget - this.facing;
    dFace = Math.atan2(Math.sin(dFace), Math.cos(dFace));
    this.facing += dFace * Math.min(1, dt * CONFIG.bot.faceLerpRate);
  }

  private defenseTick(t: RAPIER.Vector3, dt: number): void {
    const d = CONFIG.defender;
    const bp = this.ball.position();

    // Match play: a loose ball is a rebound battle, not something to guard.
    if (this.competitive && this.ball.state === 'FREE' && this.ball.holder === null) {
      this.stepToward(t, bp.x, bp.z, dt, 0.2);
      this.visual.setPose(this.speedH > 0.3 ? 'jog' : 'idle');
      if (
        Math.hypot(bp.x - t.x, bp.z - t.z) <= CONFIG.bot.grabRadius &&
        this.ball.tryGrab(this.id)
      ) {
        // ball:grabbed has already flipped our role to offense via the match
        // rules; nothing else to do this tick.
      }
      return;
    }

    // Positioning by situation:
    // - my mark has the ball -> PRESS: close to the ball itself (the body
    //   bubble stops us); this is what puts the ball inside poke reach
    // - someone else has it -> sag between my mark and the rim
    // - in flight / loose -> hold the ball->rim line
    const rimZ = CONFIG.hoop.rimCenterZ;
    const holder = this.ball.holder;
    let ax: number;
    let az: number;
    if (holder !== null && holder === this.markId) {
      ax = bp.x;
      az = bp.z;
    } else if (holder !== null && holder !== this.id) {
      const mp = this.markPosition(this.tmpMate);
      let gx = -mp.x;
      let gz = rimZ - mp.z;
      const gd = Math.hypot(gx, gz) || 1;
      ax = mp.x + (gx / gd) * d.guardOffset;
      az = mp.z + (gz / gd) * d.guardOffset;
    } else {
      let gx = -bp.x;
      let gz = rimZ - bp.z;
      const gd = Math.hypot(gx, gz) || 1;
      ax = bp.x + (gx / gd) * d.guardOffset;
      az = bp.z + (gz / gd) * d.guardOffset;
    }
    const targetX = clamp(ax, -CONFIG.court.width / 2 + 0.5, CONFIG.court.width / 2 - 0.5);
    const targetZ = clamp(az, d.minGuardZ, CONFIG.court.length - 0.5);

    this.stepToward(t, targetX, targetZ, dt, 0.15);

    // Square to the ball regardless of movement.
    this.facingTarget = Math.atan2(-(bp.x - t.x), -(bp.z - t.z));

    // Contest: hand up on any ball holder in range. Shooting only consults
    // the level while the player is the one shooting.
    const ballDist = Math.hypot(bp.x - t.x, bp.z - t.z);
    const contesting = this.ball.holder !== null && ballDist <= d.contestRadius;
    const target = contesting ? 1 - ballDist / d.contestRadius : 0;
    this.contest += (target - this.contest) * Math.min(1, dt * 8);

    // Active hands: jab at a low/dribbled ball in reach. Horizontal reach
    // with the low-ball gate — hands reach down fine; what matters is being
    // on the ball, which the press above now achieves. The gather on a shot
    // lifts the ball above defenderMaxBallY, so a shot in motion can't be
    // stripped — only careless dribbling near the defender.
    const s = CONFIG.steal;
    if (this.pokeFlash > 0) this.pokeFlash -= dt;
    const reachH = Math.hypot(bp.x - t.x, bp.z - t.z);
    if (holder !== null && holder === this.markId && bp.y <= s.defenderMaxBallY && reachH <= s.reach) {
      this.pokeTimer += dt;
      if (this.pokeTimer >= s.defenderIntervalSec) {
        this.pokeTimer = 0;
        this.pokeFlash = 0.25; // visible jab even when the poke misses
        // Standing-still dribbling gets progressively more dangerous.
        const idle = this.ball.holder === 'player' ? this.player.idleDribbleSec : 0;
        const chance = Math.min(s.idleChanceMax, s.defenderChance + idle * s.idleRampPerSec);
        if (Math.random() < chance) {
          let dx = t.x - bp.x;
          let dz = t.z - bp.z;
          const dd = Math.hypot(dx, dz) || 1;
          dx /= dd;
          dz /= dd;
          this.ball.knockLoose(this.id, {
            x: dx * s.pokeSpeed,
            y: s.pokeUp,
            z: dz * s.pokeSpeed,
          });
        }
      }
    } else {
      this.pokeTimer = 0;
    }

    this.visual.setPose(
      contesting ? (this.pokeFlash > 0 ? 'catch' : 'call') : this.speedH > 0.3 ? 'jog' : 'idle',
    );
  }

  /** 2v2: our other defender carries — space to a spot, stay available. */
  private supportTick(t: RAPIER.Vector3, dt: number): void {
    this.contest = 0;
    const res = this.stepToward(t, this.attackSpot.x, this.attackSpot.z, dt, CONFIG.bot.arriveRadius);
    if (res !== 'moving') {
      const bp = this.ball.position();
      this.facingTarget = Math.atan2(-(bp.x - t.x), -(bp.z - t.z));
    }
    this.visual.setPose(this.speedH > 0.3 ? 'jog' : 'idle');
  }

  // ---- offense (match modes set role='offense' when it has possession) ----

  private offenseTick(t: RAPIER.Vector3, dt: number): void {
    this.contest = 0;
    const b = CONFIG.bot;

    if (this.ball.holder !== this.id) {
      this.offPhase = 'FETCH';
      const bp = this.ball.position();
      if (this.ball.state === 'HELD') {
        // Someone else holds it; match rules will flip our role shortly.
        this.speedH = 0;
        this.visual.setPose('idle');
        return;
      }
      this.stepToward(t, bp.x, bp.z, dt, 0.2);
      this.visual.setPose(this.speedH > 0.3 ? 'jog' : 'idle');
      if (
        this.ball.state === 'FREE' &&
        Math.hypot(bp.x - t.x, bp.z - t.z) <= b.grabRadius &&
        this.ball.tryGrab(this.id)
      ) {
        this.pickAttackSpot();
        this.offPhase = 'ATTACK';
        this.visual.setPose('hold');
      }
      return;
    }

    // Safety: holding but never assigned an attack (shouldn't happen, but a
    // stale FETCH here would drive to (0,0) under the rim).
    if (this.offPhase === 'FETCH') {
      this.pickAttackSpot();
      this.offPhase = 'ATTACK';
    }

    if (this.offPhase === 'WINDUP') {
      this.faceToward(0, CONFIG.hoop.rimCenterZ, t);
      this.windupTimer -= dt;
      this.liftBallForShot(t, 1 - Math.max(0, this.windupTimer / b.shootWindupSec));
      if (this.windupTimer <= 0) this.shoot(t);
      return;
    }

    // ATTACK: drive to the chosen spot; if the player walls us off, swing to
    // a different one instead of stalling forever.
    this.holdBallAtChest(t);
    this.visual.setPose('hold');
    const res = this.stepToward(t, this.attackSpot.x, this.attackSpot.z, dt, CONFIG.bot.arriveRadius);
    if (res === 'arrived') {
      this.offPhase = 'WINDUP';
      this.windupTimer = b.shootWindupSec;
      this.visual.setPose('shoot');
      this.faceToward(0, CONFIG.hoop.rimCenterZ, t);
    } else if (res === 'blocked') {
      this.blockTimer += dt;
      if (this.blockTimer >= CONFIG.defender.stallSec) {
        this.pickAttackSpot();
        this.blockTimer = 0;
      }
    } else {
      this.blockTimer = 0;
    }
  }

  private pickAttackSpot(): void {
    const spots = CONFIG.bot.spots;
    const s = spots[Math.floor(Math.random() * spots.length)] ?? spots[0]!;
    this.attackSpot.set(s.x, 0, s.z);
  }

  private holdBallAtChest(t: RAPIER.Vector3): void {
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

  private liftBallForShot(t: RAPIER.Vector3, k: number): void {
    if (this.ball.holder !== this.id) return;
    const b = CONFIG.bot;
    const fx = -Math.sin(this.facing);
    const fz = -Math.cos(this.facing);
    const y0 = this.feetY(t.y) + b.chestHeight;
    const y1 = this.feetY(t.y) + b.shootReleaseHeight;
    const s = smoothstep(k < 0 ? 0 : k > 1 ? 1 : k);
    const fwd = b.holdForward - b.shootPullback * s;
    this.ball.setHeldTransform({
      x: t.x + fx * fwd,
      y: y0 + (y1 - y0) * s,
      z: t.z + fz * fwd,
    });
  }

  /** Same skill table as the teammate: shared pipeline, synthesized error. */
  private shoot(t: RAPIER.Vector3): void {
    const b = CONFIG.bot;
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
    this.offPhase = 'FETCH';
    this.visual.setPose('idle');
  }

  private faceToward(x: number, z: number, t: RAPIER.Vector3): void {
    this.facingTarget = Math.atan2(-(x - t.x), -(z - t.z));
  }

  private feetY(centerY: number): number {
    return centerY - (CONFIG.bot.capsuleHalfHeight + CONFIG.bot.capsuleRadius);
  }

  /** Kinematic steering with stop-short vs other bodies. */
  private stepToward(
    t: RAPIER.Vector3,
    x: number,
    z: number,
    dt: number,
    arriveRadius: number,
  ): 'arrived' | 'blocked' | 'moving' {
    const d = CONFIG.defender;
    const dx = x - t.x;
    const dz = z - t.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= arriveRadius) {
      this.speedH = 0;
      return 'arrived';
    }
    const step = Math.min(d.speed * dt, dist);
    const nx = t.x + (dx / dist) * step;
    const nz = t.z + (dz / dist) * step;
    const pp = this.player.physicsPosition(this.tmpPlayer);
    let blocked = Math.hypot(nx - pp.x, nz - pp.z) < d.keepDistance;
    if (!blocked && this.teammate.isActive) {
      const mp = this.teammate.chestPosition(this.tmpMate);
      blocked = Math.hypot(nx - mp.x, nz - mp.z) < d.keepDistance;
    }
    if (blocked) {
      this.speedH = 0;
      return 'blocked';
    }
    this.body.setNextKinematicTranslation({ x: nx, y: t.y, z: nz });
    this.speedH = step / dt;
    this.facingTarget = Math.atan2(-dx, -dz);
    return 'moving';
  }

  update(dt: number, _alpha: number): void {
    this.visual.group.rotation.y = this.facing;
    this.visual.update(dt, this.speedH);
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}
