import * as THREE from 'three';
import type { Ball } from '../ball/Ball';
import { computeShot, launchAngleFor, rimTargetFrom } from '../ball/shotMath';
import { solveShot } from '../ball/shotSolver';
import { CONFIG } from '../config';
import { HUD_STATE } from '../engine/hudState';
import type { EngineContext, GameSystem } from '../engine/types';
import { clipEventTime } from './ArmPoses';
import type { PlayerController } from './PlayerController';

const DEG2RAD = Math.PI / 180;
// Dotted-sphere arc: WebGL ignores line widths >1px, so dots are how the
// preview gets visual thickness.
const PREVIEW_POINTS = 28;
const PREVIEW_DOT_RADIUS = 0.04;

type Phase = 'IDLE' | 'CHARGING' | 'RELEASING';

interface MeterWindows {
  pw: number; // perfect half-width
  gw: number; // good half-width
  chargeDur: number;
  moving: boolean;
  airborne: boolean;
}

/**
 * The shot loop: hold LMB to charge (meter + gather into the shot pocket),
 * release to fire. Timing error perturbs the analytic solution — a perfect
 * release reproduces it exactly; the ball is always a real projectile.
 *
 * The launch is scheduled on the fixed timestep at the SHOOTING clip's
 * 'release' key time (clipEventTime), keeping physics deterministic while the
 * visual clip plays on the render thread.
 */
export class Shooting implements GameSystem {
  private ctx!: EngineContext;
  private phase: Phase = 'IDLE';
  private meterValue = 0;
  private chargeTime = 0;
  private releaseTimer = 0;
  private releaseDuration = 0;
  private error = 0; // e, captured at release input
  private errorMoving = false;
  private errorAirborne = false;

  private readonly gatherFrom = new THREE.Vector3();
  private readonly releaseFrom = new THREE.Vector3();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();

  private previewEnabled = CONFIG.debug.trajectoryPreviewDefault;
  /** True from a G-key launch until that shot resolves; gates stats. */
  private debugShotLive = false;
  private previewDots!: THREE.InstancedMesh;
  private readonly previewMatrix = new THREE.Matrix4();

  constructor(
    private readonly player: PlayerController,
    private readonly ball: Ball,
  ) {}

  /** Set by main wiring: blocks charge start while another action (passing)
   *  controls the held ball. */
  blockedBy: (() => boolean) | null = null;

  /** Set by main wiring: 0..1 defensive contest pressure (shrinks windows). */
  contestLevel: (() => number) | null = null;

  /** True while charging or releasing — Possession yields ball control. */
  get active(): boolean {
    return this.phase !== 'IDLE';
  }

  init(ctx: EngineContext): void {
    this.ctx = ctx;

    this.previewDots = new THREE.InstancedMesh(
      new THREE.SphereGeometry(PREVIEW_DOT_RADIUS, 8, 6),
      new THREE.MeshBasicMaterial({
        color: 0x9fd9ff,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      }),
      PREVIEW_POINTS,
    );
    this.previewDots.frustumCulled = false;
    this.previewDots.visible = false;
    ctx.scene.add(this.previewDots);

    // Session stats: this system is the player's scorekeeper. G-key debug
    // tosses are excluded so they can't pad the session numbers.
    ctx.events.on('ball:released', ({ kind, by }) => {
      if (kind === 'shot' && by === 'player' && !this.debugShotLive) {
        HUD_STATE.stats.attempts += 1;
      }
    });
    ctx.events.on('shot:scored', ({ points, by }) => {
      if (by === 'player' && !this.debugShotLive) {
        HUD_STATE.score += points;
        HUD_STATE.stats.makes += 1;
        HUD_STATE.stats.streak += 1;
      }
      this.debugShotLive = false;
    });
    ctx.events.on('shot:missed', ({ by }) => {
      if (by === 'player' && !this.debugShotLive) HUD_STATE.stats.streak = 0;
      this.debugShotLive = false;
    });
  }

  fixedUpdate(dt: number): void {
    const input = this.ctx.input;
    if (input.consumePress('KeyT')) this.previewEnabled = !this.previewEnabled;
    if (input.consumePress('KeyG') && this.phase === 'IDLE') this.debugToss();

    switch (this.phase) {
      case 'IDLE':
        if (
          this.ball.holder === 'player' &&
          !this.blockedBy?.() &&
          input.consumeMousePress(0)
        ) {
          this.startCharge();
        }
        break;
      case 'CHARGING':
        this.tickCharge(dt);
        break;
      case 'RELEASING':
        this.tickRelease(dt);
        break;
    }
  }

  update(_dt: number, _alpha: number): void {
    const show = this.phase === 'CHARGING' && this.previewEnabled;
    this.previewDots.visible = show;
    if (show) this.updatePreview();
  }

  private startCharge(): void {
    this.phase = 'CHARGING';
    this.meterValue = 0;
    this.chargeTime = 0;
    this.gatherFrom.copy(this.ball.position());
    this.player.dribble = null;
    this.player.arms.setState('SHOT_SET');
  }

  private tickCharge(dt: number): void {
    if (this.ball.holder !== 'player') {
      // Possession ended externally; abort cleanly.
      this.phase = 'IDLE';
      HUD_STATE.meter.visible = false;
      return;
    }

    const w = this.meterWindows();
    this.chargeTime += dt;
    this.meterValue += dt / w.chargeDur;

    // Gather the ball from wherever the dribble left it into the shot pocket.
    const pocket = this.camSpaceToWorld(CONFIG.shot.pocket, this.tmpA);
    const k = smoothstep(Math.min(1, this.chargeTime / CONFIG.shot.gatherTimeSec));
    this.tmpB.lerpVectors(this.gatherFrom, pocket, k);
    this.ball.setHeldTransform(this.tmpB);

    const c = CONFIG.meter.perfectCenter;
    HUD_STATE.meter.visible = true;
    HUD_STATE.meter.value = Math.min(1, this.meterValue);
    HUD_STATE.meter.perfectWindow = [c - w.pw, c + w.pw];
    HUD_STATE.meter.goodWindow = [c - w.gw, c + w.gw];

    if (!this.ctx.input.isMouseDown(0) || this.meterValue >= 1) this.beginRelease(w);
  }

  private beginRelease(w: MeterWindows): void {
    const m = CONFIG.meter;
    const val = Math.min(1, this.meterValue);
    const eRaw = val - m.perfectCenter;

    let grade: 'PERFECT' | 'GOOD' | 'EARLY' | 'LATE';
    if (Math.abs(eRaw) <= w.pw) {
      grade = 'PERFECT';
      this.error = 0;
    } else {
      this.error = Math.sign(eRaw) * Math.min((Math.abs(eRaw) - w.pw) / w.gw, m.maxError);
      grade = Math.abs(eRaw) <= w.gw ? 'GOOD' : eRaw < 0 ? 'EARLY' : 'LATE';
    }
    this.errorMoving = w.moving;
    this.errorAirborne = w.airborne;
    this.ctx.events.emit('shot:graded', { grade, by: 'player' });

    this.phase = 'RELEASING';
    this.releaseTimer = 0;
    this.releaseDuration = Math.max(CONFIG.physics.fixedDt, clipEventTime('SHOOTING', 'release'));
    this.releaseFrom.copy(this.ball.position());
    this.player.arms.playClip('SHOOTING');
    HUD_STATE.meter.visible = false;
  }

  private tickRelease(dt: number): void {
    if (this.ball.holder !== 'player') {
      // Possession yanked mid-release (e.g. debug respawn) — abort, don't
      // ghost-launch a ball we no longer hold.
      this.phase = 'IDLE';
      return;
    }
    this.releaseTimer += dt;
    const k = smoothstep(Math.min(1, this.releaseTimer / this.releaseDuration));
    const releasePoint = this.camSpaceToWorld(CONFIG.shot.release, this.tmpA);
    this.tmpB.lerpVectors(this.releaseFrom, releasePoint, k);
    this.ball.setHeldTransform(this.tmpB);
    if (this.releaseTimer >= this.releaseDuration) this.launchShot();
  }

  /** Solve at the actual ball position at the release instant, then perturb. */
  private launchShot(): void {
    const P = this.ball.position();
    const shot = computeShot(P, this.error, {
      moving: this.errorMoving,
      airborne: this.errorAirborne,
    });
    const feet = this.player.physicsPosition(this.tmpB);
    this.debugShotLive = false;
    this.ball.launch(shot.velocity, shot.spin, 'shot', 'player', shot.flightTime, {
      x: feet.x,
      y: feet.y,
      z: feet.z,
    });
    this.phase = 'IDLE';
  }

  /** G key: zero-error solver shot from the FT line — rim/CCD verification. */
  private debugToss(): void {
    if (this.ball.state === 'HELD') return;
    const release = CONFIG.debug.tossRelease;
    const shot = computeShot(release, 0);
    if (!shot.valid) return; // don't reset the ball for a non-arcing toss
    this.ball.resetTo(release);
    this.debugShotLive = true;
    this.ball.launch(shot.velocity, shot.spin, 'shot', 'player', shot.flightTime);
  }

  /** Distance/movement-scaled meter parameters, recomputed live each tick. */
  private meterWindows(): MeterWindows {
    const m = CONFIG.meter;
    const pos = this.player.physicsPosition(this.tmpA);
    const d = Math.hypot(pos.x - 0, pos.z - CONFIG.hoop.rimCenterZ);
    const dN = Math.min(1, d / CONFIG.court.threePointRadius);
    const moving = this.player.horizontalSpeed > m.moveSpeedThreshold;
    const airborne = !this.player.isGrounded;
    const contest = this.contestLevel?.() ?? 0;
    const scale =
      lerp(1, m.windowShrinkFar, dN) *
      (moving ? m.movePenaltyWindow : 1) *
      (airborne ? m.airPenaltyWindow : 1) *
      (1 - contest * (1 - m.contestWindowPenalty));
    return {
      pw: m.perfectHalfBase * scale,
      gw: m.goodHalfBase * scale,
      chargeDur: lerp(m.chargeTimeNear, m.chargeTimeFar, dN),
      moving,
      airborne,
    };
  }

  /** Preview shows the unperturbed (perfect) trajectory from the release point. */
  private updatePreview(): void {
    const s = CONFIG.shot;
    const P = this.camSpaceToWorld(CONFIG.shot.release, this.tmpA);
    const { target, d } = rimTargetFrom(P);
    const g = 9.81 * CONFIG.physics.gravityScale;
    const sol = solveShot(P, target, launchAngleFor(d), g, {
      maxAngleRad: s.maxLaunchAngleDeg * DEG2RAD,
      descentMargin: s.descentMargin,
    });
    if (!sol.valid) {
      this.previewDots.visible = false;
      return;
    }
    const tEnd = sol.flightTime;
    for (let i = 0; i < PREVIEW_POINTS; i += 1) {
      const t = (i / (PREVIEW_POINTS - 1)) * tEnd;
      this.previewMatrix.setPosition(
        P.x + sol.velocity.x * t,
        P.y + sol.velocity.y * t - 0.5 * g * t * t,
        P.z + sol.velocity.z * t,
      );
      this.previewDots.setMatrixAt(i, this.previewMatrix);
    }
    this.previewDots.instanceMatrix.needsUpdate = true;
  }

  private camSpaceToWorld(off: { x: number; y: number; z: number }, out: THREE.Vector3): THREE.Vector3 {
    const cam = this.ctx.camera;
    return out.set(off.x, off.y, off.z).applyQuaternion(cam.quaternion).add(cam.position);
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}
