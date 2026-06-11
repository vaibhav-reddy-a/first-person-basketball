import * as THREE from 'three';
import type { Ball } from '../ball/Ball';
import { solveShot } from '../ball/shotSolver';
import { CONFIG } from '../config';
import type { EngineContext, GameSystem, Vec3Like } from '../engine/types';
import type { PlayerController } from './PlayerController';

const DEG2RAD = Math.PI / 180;

/**
 * Catch volume + reactions: a generous sphere in front of the camera catches
 * airborne (IN_FLIGHT) balls automatically — READY_TO_CATCH as one approaches,
 * CATCHING clip + camera shake on the grab. The same volume math will serve
 * the bot in M6 via isCatchable.
 *
 * Also owns the B-key debug spawner that lobs the ball at the player.
 */
export class Catching implements GameSystem {
  private ctx!: EngineContext;
  private readonly center = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly toCenter = new THREE.Vector3();

  private stealDwell = 0;

  constructor(
    private readonly player: PlayerController,
    private readonly ball: Ball,
  ) {}

  init(ctx: EngineContext): void {
    this.ctx = ctx;
  }

  fixedUpdate(dt: number): void {
    if (this.ctx.input.consumePress('KeyB')) this.spawnLob();

    const cfg = CONFIG.catch;
    const arms = this.player.arms;

    if (this.ball.state !== 'IN_FLIGHT') {
      // A bot is carrying the ball: stay on it to knock it loose.
      if (this.ball.state === 'HELD' && this.ball.holder !== 'player') {
        this.tickSteal(dt);
        return;
      }
      this.stealDwell = 0;
      if (arms.poseName === 'READY_TO_CATCH') arms.setState('IDLE');
      return;
    }
    this.stealDwell = 0;

    const cam = this.ctx.camera;
    cam.getWorldDirection(this.fwd);
    this.center.copy(cam.position).addScaledVector(this.fwd, cfg.ahead);
    this.center.y += cfg.heightOffset;

    const ballPos = this.ball.position();
    this.toCenter.subVectors(this.center, ballPos);
    const dist = this.toCenter.length();
    const approaching = this.ball.velocity().dot(this.toCenter) > 0;

    if (dist <= cfg.radius && this.ball.tryGrab('player')) {
      arms.playClip('CATCHING');
      this.player.addShake(cfg.shakeAmp);
      return;
    }

    // Anticipation pose while a ball is incoming; only from neutral states.
    if (dist <= cfg.readyRadius && approaching) {
      if (arms.poseName === 'IDLE' || arms.poseName === 'MOVING') {
        arms.setState('READY_TO_CATCH');
      }
    } else if (arms.poseName === 'READY_TO_CATCH') {
      arms.setState('IDLE');
    }
  }

  update(_dt: number, _alpha: number): void {}

  /**
   * Face the carried ball within arm's reach and hold there briefly to poke
   * it free. 3D reach means a rising shot windup can be jumped at and
   * deflected, but a ball lifted overhead drifts out of range on its own.
   */
  private tickSteal(dt: number): void {
    const s = CONFIG.steal;
    const arms = this.player.arms;
    const cam = this.ctx.camera;
    const ballPos = this.ball.position();

    this.toCenter.subVectors(ballPos, cam.position);
    const dist = this.toCenter.length();
    cam.getWorldDirection(this.fwd);
    const facingDot = dist > 1e-4 ? this.toCenter.multiplyScalar(1 / dist).dot(this.fwd) : 0;

    const inZone = dist <= s.reach && facingDot >= s.playerFacingCos;

    // Jump-block: airborne with a hand on a high ball (a shot windup) is an
    // instant deflection — the dwell timer would never survive a jump arc.
    if (inZone && !this.player.isGrounded && ballPos.y >= s.blockMinBallY) {
      this.stealDwell = 0;
      let dx = cam.position.x - ballPos.x;
      let dz = cam.position.z - ballPos.z;
      const d = Math.hypot(dx, dz) || 1;
      this.ball.knockLoose('player', {
        x: (dx / d) * s.pokeSpeed,
        y: s.blockPokeUp,
        z: (dz / d) * s.pokeSpeed,
      });
      return;
    }

    if (inZone) {
      if (arms.poseName === 'IDLE' || arms.poseName === 'MOVING') {
        arms.setState('READY_TO_CATCH');
      }
      this.stealDwell += dt;
      if (this.stealDwell >= s.playerDwellSec) {
        this.stealDwell = 0;
        let dx = cam.position.x - ballPos.x;
        let dz = cam.position.z - ballPos.z;
        const d = Math.hypot(dx, dz) || 1;
        dx /= d;
        dz /= d;
        this.ball.knockLoose('player', {
          x: dx * s.pokeSpeed,
          y: s.pokeUp,
          z: dz * s.pokeSpeed,
        });
      }
    } else {
      // Gentle decay: hounding the carrier counts cumulatively, so brief
      // separations while it re-routes don't zero the 3-second clock.
      this.stealDwell = Math.max(0, this.stealDwell - dt);
      if (arms.poseName === 'READY_TO_CATCH') arms.setState('IDLE');
    }
  }

  /** B key: teleport the ball out in front and lob it at the chest. */
  private spawnLob(): void {
    const sp = CONFIG.catch.spawner;
    const court = CONFIG.court;
    const p = this.player.physicsPosition(this.toCenter);

    const spread = (Math.random() * 2 - 1) * sp.coneDeg * DEG2RAD;
    const ang = this.player.yawAngle + spread;
    const dist = sp.minDist + Math.random() * (sp.maxDist - sp.minDist);
    const spawn: Vec3Like = {
      x: clamp(
        p.x - Math.sin(ang) * dist,
        -(court.width / 2 - sp.courtMargin),
        court.width / 2 - sp.courtMargin,
      ),
      y: sp.height,
      z: clamp(p.z - Math.cos(ang) * dist, sp.courtMargin, court.length - sp.courtMargin),
    };

    const target: Vec3Like = { x: p.x, y: p.y + CONFIG.pass.receiverChestOffset, z: p.z };
    const sol = solveShot(spawn, target, sp.lobAngleDeg * DEG2RAD, 9.81 * CONFIG.physics.gravityScale, {
      maxAngleRad: CONFIG.shot.maxLaunchAngleDeg * DEG2RAD,
    });
    if (!sol.valid) return;

    this.ball.resetTo(spawn);
    this.ball.launch(sol.velocity, { x: 0, y: 0, z: 0 }, 'pass', 'bot', sol.flightTime);
    this.ctx.events.emit('pass:incoming', { target: 'player', eta: sol.flightTime });
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
