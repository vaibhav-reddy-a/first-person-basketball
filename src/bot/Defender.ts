import * as RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Ball } from '../ball/Ball';
import { CONFIG } from '../config';
import type { ActorId, EngineContext, GameSystem } from '../engine/types';
import type { PlayerController } from '../player/PlayerController';
import type { Bot } from './Bot';
import { BotBody } from './BotBody';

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
  private readonly tmpPlayer = new THREE.Vector3();
  private readonly tmpMate = new THREE.Vector3();

  constructor(
    private readonly player: PlayerController,
    private readonly teammate: Bot,
    private readonly ball: Ball,
    readonly id: ActorId = 'def1',
  ) {}

  /** 0 = uncontested, 1 = fully closed out. Shooting multiplies its windows. */
  contestLevel(): number {
    return this.active ? this.contest : 0;
  }

  setActive(active: boolean): void {
    this.active = active;
    this.root.visible = active;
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
    const d = CONFIG.defender;
    const t = this.body.translation();
    const pp = this.player.physicsPosition(this.tmpPlayer);
    const mp = this.teammate.chestPosition(this.tmpMate);

    // The threat is the ball, wherever it is — in the player's hands, the
    // teammate's, mid-flight, or loose. Guard spot: on the ball→rim line,
    // guardOffset behind the ball.
    const bp = this.ball.position();
    const rimZ = CONFIG.hoop.rimCenterZ;
    let gx = -bp.x;
    let gz = rimZ - bp.z;
    const gd = Math.hypot(gx, gz) || 1;
    gx /= gd;
    gz /= gd;
    const targetX = clamp(bp.x + gx * d.guardOffset, -CONFIG.court.width / 2 + 0.5, CONFIG.court.width / 2 - 0.5);
    const targetZ = clamp(bp.z + gz * d.guardOffset, d.minGuardZ, CONFIG.court.length - 0.5);

    // Move; stop short of other bodies (a kinematic capsule would shove the
    // player and would overlap the kinematic teammate).
    const dx = targetX - t.x;
    const dz = targetZ - t.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.15) {
      const step = Math.min(d.speed * dt, dist);
      const nx = t.x + (dx / dist) * step;
      const nz = t.z + (dz / dist) * step;
      if (
        Math.hypot(nx - pp.x, nz - pp.z) >= d.keepDistance &&
        Math.hypot(nx - mp.x, nz - mp.z) >= d.keepDistance
      ) {
        this.body.setNextKinematicTranslation({ x: nx, y: t.y, z: nz });
        this.speedH = step / dt;
      } else {
        this.speedH = 0;
      }
    } else {
      this.speedH = 0;
    }

    // Square to the ball.
    this.facingTarget = Math.atan2(-(bp.x - t.x), -(bp.z - t.z));
    let dFace = this.facingTarget - this.facing;
    dFace = Math.atan2(Math.sin(dFace), Math.cos(dFace));
    this.facing += dFace * Math.min(1, dt * CONFIG.bot.faceLerpRate);

    // Contest: hand up on any ball holder in range. Shooting only consults
    // the level while the player is the one shooting.
    const ballDist = Math.hypot(bp.x - t.x, bp.z - t.z);
    const contesting = this.ball.holder !== null && ballDist <= d.contestRadius;
    const target = contesting ? 1 - ballDist / d.contestRadius : 0;
    this.contest += (target - this.contest) * Math.min(1, dt * 8);

    this.visual.setPose(contesting ? 'call' : this.speedH > 0.3 ? 'jog' : 'idle');
  }

  update(dt: number, _alpha: number): void {
    this.visual.group.rotation.y = this.facing;
    this.visual.update(dt, this.speedH);
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
