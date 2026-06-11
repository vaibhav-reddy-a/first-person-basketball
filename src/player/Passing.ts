import * as THREE from 'three';
import type { Ball } from '../ball/Ball';
import { solveShot } from '../ball/shotSolver';
import type { ShotSolution, Vec3 } from '../ball/shotSolver';
import { CONFIG } from '../config';
import type { EngineContext, GameSystem } from '../engine/types';
import { clipEventTime } from './ArmPoses';
import type { PlayerController } from './PlayerController';
import type { Shooting } from './Shooting';

const DEG2RAD = Math.PI / 180;

/** What Passing needs to know about a receiver (the bot implements this). */
export interface PassTarget {
  /** Inactive receivers (mode roster) can't be passed to. */
  readonly isActive: boolean;
  chestPosition(out: THREE.Vector3): THREE.Vector3;
  velocity(out: THREE.Vector3): THREE.Vector3;
}

/**
 * E-key pass to the bot: chest pass (flat) inside lobDistance, lob beyond it,
 * with one fixed-point lead iteration so a moving receiver is led. The launch
 * is scheduled at the PASSING clip's release key on the fixed timestep, like
 * shooting.
 */
export class Passing implements GameSystem {
  private ctx!: EngineContext;
  private phase: 'IDLE' | 'WINDING' = 'IDLE';
  private timer = 0;
  private duration = 0;
  private readonly windFrom = new THREE.Vector3();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpC = new THREE.Vector3();

  constructor(
    private readonly player: PlayerController,
    private readonly ball: Ball,
    private readonly target: PassTarget,
    private readonly shooting: Shooting,
  ) {}

  get active(): boolean {
    return this.phase !== 'IDLE';
  }

  init(ctx: EngineContext): void {
    this.ctx = ctx;
  }

  fixedUpdate(dt: number): void {
    if (this.phase === 'IDLE') {
      if (
        this.ctx.input.consumePress('KeyE') &&
        this.ball.holder === 'player' &&
        this.target.isActive &&
        !this.shooting.active
      ) {
        this.phase = 'WINDING';
        this.timer = 0;
        this.duration = Math.max(CONFIG.physics.fixedDt, clipEventTime('PASSING', 'release'));
        this.windFrom.copy(this.ball.position());
        this.player.dribble = null;
        this.player.arms.playClip('PASSING');
      }
      return;
    }

    if (this.ball.holder !== 'player') {
      this.phase = 'IDLE';
      return;
    }
    this.timer += dt;
    const hold = this.camSpaceToWorld(CONFIG.pass.holdOffset, this.tmpA);
    const k = smoothstep(Math.min(1, this.timer / this.duration));
    this.tmpB.lerpVectors(this.windFrom, hold, k);
    this.ball.setHeldTransform(this.tmpB);
    if (this.timer >= this.duration) this.releasePass();
  }

  update(_dt: number, _alpha: number): void {}

  private releasePass(): void {
    const p = CONFIG.pass;
    const P = this.ball.position();
    const chest = this.target.chestPosition(this.tmpA);

    // Lead a moving receiver: solve to where they are, then re-solve to where
    // they'll be after that flight time.
    let sol = this.solvePass(P, { x: chest.x, y: chest.y, z: chest.z });
    if (sol.flightTime > 0) {
      const v = this.target.velocity(this.tmpC);
      const lead = sol.flightTime * p.leadFactor;
      sol = this.solvePass(P, {
        x: chest.x + v.x * lead,
        y: chest.y,
        z: chest.z + v.z * lead,
      });
    }

    const dx = chest.x - P.x;
    const dz = chest.z - P.z;
    const d = Math.hypot(dx, dz) || 1;
    const vel =
      sol.velocity.x === 0 && sol.velocity.y === 0 && sol.velocity.z === 0
        ? { x: (dx / d) * p.fallbackSpeed, y: p.fallbackUp, z: (dz / d) * p.fallbackSpeed }
        : sol.velocity;
    const spin = {
      x: -(dz / d) * p.backspinRadPerSec,
      y: 0,
      z: (dx / d) * p.backspinRadPerSec,
    };

    this.ball.launch(vel, spin, 'pass', 'player', sol.flightTime);
    this.ctx.events.emit('pass:incoming', { target: 'bot', eta: sol.flightTime });
    this.phase = 'IDLE';
  }

  private solvePass(from: THREE.Vector3 | Vec3, to: Vec3): ShotSolution {
    const p = CONFIG.pass;
    const d = Math.hypot(to.x - from.x, to.z - from.z);
    const angle = (d > p.lobDistance ? p.lobAngleDeg : p.chestAngleDeg) * DEG2RAD;
    return solveShot(
      { x: from.x, y: from.y, z: from.z },
      to,
      angle,
      9.81 * CONFIG.physics.gravityScale,
      { maxAngleRad: CONFIG.shot.maxLaunchAngleDeg * DEG2RAD },
    );
  }

  private camSpaceToWorld(off: { x: number; y: number; z: number }, out: THREE.Vector3): THREE.Vector3 {
    const cam = this.ctx.camera;
    return out.set(off.x, off.y, off.z).applyQuaternion(cam.quaternion).add(cam.position);
  }
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}
