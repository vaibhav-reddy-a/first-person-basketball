import * as THREE from 'three';
import type { Ball } from '../ball/Ball';
import { CONFIG } from '../config';
import { HUD_STATE } from '../engine/hudState';
import type { EngineContext, GameSystem } from '../engine/types';
import type { Passing } from './Passing';
import type { PlayerController } from './PlayerController';
import type { Shooting } from './Shooting';

/**
 * Player possession: auto-pickup of a loose ball, then a kinematic
 * auto-dribble at the player's side (or a chest carry while airborne). The
 * ball's vertical path is a parabola in phase — fast at the floor, slow at
 * the hand — and the right arm rides it via PlayerController.dribbleHeight01.
 */
export class Possession implements GameSystem {
  private ctx!: EngineContext;
  private phase = 0;
  private holding = false;
  private readonly playerPos = new THREE.Vector3();
  private readonly dribbleState = { height01: 0, world: new THREE.Vector3() };

  constructor(
    private readonly player: PlayerController,
    private readonly ball: Ball,
    private readonly shooting: Shooting,
    private readonly passing: Passing,
  ) {}

  init(ctx: EngineContext): void {
    this.ctx = ctx;
  }

  fixedUpdate(dt: number): void {
    // Shooting/Passing own the held ball (gather, windup, release) while active.
    if (this.shooting.active || this.passing.active) return;

    const cfg = CONFIG.possession;
    this.player.physicsPosition(this.playerPos);

    if (!this.holding) {
      if (this.ball.holder === 'player') {
        // Adopt possession gained elsewhere (Catching) — flow into the dribble.
        // setState is a no-op while the CATCHING clip plays; it exits to
        // HOLDING on its own.
        this.adopt();
      } else if (
        this.ball.state === 'FREE' &&
        this.ball.position().distanceTo(this.playerPos) <= cfg.pickupRadius &&
        this.ball.tryGrab('player')
      ) {
        this.adopt();
      }
    }

    if (!this.holding) return;

    // Possession can end externally (respawn, steal, shooting/passing).
    if (this.ball.holder !== 'player') {
      this.holding = false;
      this.player.dribble = null;
      this.player.idleDribbleSec = 0;
      HUD_STATE.possession = null;
      this.player.arms.setState('IDLE');
      return;
    }

    const yaw = this.player.yawAngle;
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    // right = (cosY, 0, -sinY), forward = (-sinY, 0, -cosY) in yaw space.
    const ax =
      this.playerPos.x + cosY * cfg.anchorRight - sinY * cfg.anchorForward;
    const az =
      this.playerPos.z - sinY * cfg.anchorRight - cosY * cfg.anchorForward;

    if (this.player.isGrounded) {
      this.player.arms.setState('HOLDING');
      // Standing-still dribbling is exposed ball time; defenders ramp up on it.
      this.player.idleDribbleSec =
        this.player.horizontalSpeed < CONFIG.steal.idleSpeedThreshold
          ? this.player.idleDribbleSec + dt
          : 0;
      const prev = this.phase % 1;
      this.phase += dt / cfg.dribblePeriodSec;
      const p = this.phase % 1;
      // Kinematic contacts don't generate collision events — emit the bounce
      // at the bottom of the cycle with the equivalent free-fall speed.
      if (prev < 0.5 && p >= 0.5) {
        this.ctx.events.emit('ball:bounce', {
          impactSpeed: Math.sqrt(2 * 9.81 * CONFIG.physics.gravityScale * cfg.dribbleTopY),
          surface: 'floor',
        });
      }
      const u = 2 * p - 1; // -1 at hand, 0 at floor, +1 back at hand
      const height01 = u * u;
      const y =
        CONFIG.ball.radius + (cfg.dribbleTopY - CONFIG.ball.radius) * height01;
      this.ball.setHeldTransform({ x: ax, y, z: az });
      this.dribbleState.height01 = height01;
      this.dribbleState.world.set(ax, y, az);
      this.player.dribble = this.dribbleState;
    } else {
      // Airborne: tuck the ball into a two-handed chest cradle.
      this.player.arms.setState('CARRY');
      this.player.dribble = null;
      this.player.idleDribbleSec = 0;
      const c = cfg.carry;
      this.ball.setHeldTransform({
        x: this.playerPos.x + cosY * c.right - sinY * c.forward,
        y: this.playerPos.y + c.up,
        z: this.playerPos.z - sinY * c.right - cosY * c.forward,
      });
      this.phase = 0;
    }
  }

  update(_dt: number, _alpha: number): void {}

  private adopt(): void {
    this.holding = true;
    this.phase = 0; // phase 0 = ball at the hand
    this.player.arms.setState('HOLDING');
    HUD_STATE.possession = 'player';
  }
}
