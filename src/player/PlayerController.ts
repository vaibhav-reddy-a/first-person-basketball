import * as RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { CONFIG } from '../config';
import type { InterpolatedBody } from '../engine/physics';
import type { EngineContext, GameSystem } from '../engine/types';
import { Arms } from './Arms';

const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

/**
 * First-person controller: dynamic capsule with locked rotations, moved by
 * velocity steering in fixedUpdate; mouse look applied per render frame for
 * input latency. The camera follows the capsule's interpolated transform.
 * Owns the Arms rig and feeds it locomotion data.
 */
export class PlayerController implements GameSystem {
  readonly arms = new Arms();

  private ctx!: EngineContext;
  private body!: RAPIER.RigidBody;
  private collider!: RAPIER.Collider;
  private ib!: InterpolatedBody;
  /** Interpolation target — never added to the scene, only read for camera placement. */
  private readonly followTarget = new THREE.Object3D();

  private yaw = 0; // spawn faces -z, toward the hoop
  private pitch = 0;
  private yawDelta = 0;
  private pitchDelta = 0;
  private grounded = false;
  private stridePhase = 0;
  private speedH = 0;

  init(ctx: EngineContext): void {
    this.ctx = ctx;
    const p = CONFIG.player;
    const centerY = p.capsuleHalfHeight + p.capsuleRadius;

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(p.spawn.x, centerY + 0.02, p.spawn.z)
      .lockRotations();
    this.body = ctx.world.createRigidBody(bodyDesc);

    // Min combine rules: without them the floor's bouncy restitution (tuned
    // for the ball) would average in and make the player bounce on landing.
    const colliderDesc = RAPIER.ColliderDesc.capsule(p.capsuleHalfHeight, p.capsuleRadius)
      .setFriction(0) // steering handles ground drag; no wall-sticking
      .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
      .setRestitution(0)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min);
    this.collider = ctx.world.createCollider(colliderDesc, this.body);
    ctx.physics.tag(this.collider, 'body');

    this.ib = ctx.physics.register(this.body, this.followTarget);
    this.arms.init(ctx);
  }

  /** Mode (re)start: teleport to spawn, zero motion, face the hoop. */
  reset(): void {
    const p = CONFIG.player;
    this.body.setTranslation(
      { x: p.spawn.x, y: p.capsuleHalfHeight + p.capsuleRadius + 0.02, z: p.spawn.z },
      true,
    );
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.ib.teleport();
    this.yaw = 0;
    this.pitch = 0;
    this.dribble = null;
  }

  fixedUpdate(dt: number): void {
    const p = CONFIG.player;
    const input = this.ctx.input;
    const v = this.body.linvel();

    // Ground probe: short ray down from the capsule center, ignoring self.
    const t = this.body.translation();
    const ray = new RAPIER.Ray({ x: t.x, y: t.y, z: t.z }, { x: 0, y: -1, z: 0 });
    const reach = p.capsuleHalfHeight + p.capsuleRadius + p.groundProbeExtra;
    const hit = this.ctx.world.castRay(ray, reach, true, undefined, undefined, this.collider, this.body);
    const wasGrounded = this.grounded;
    this.grounded = hit !== null;
    if (!wasGrounded && this.grounded && -v.y >= p.landedEventMinSpeed) {
      this.ctx.events.emit('player:landed', { impactSpeed: -v.y });
    }

    // Wish direction in world space from camera yaw.
    const fwd = (input.isDown('KeyW') ? 1 : 0) - (input.isDown('KeyS') ? 1 : 0);
    const side = (input.isDown('KeyD') ? 1 : 0) - (input.isDown('KeyA') ? 1 : 0);
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    let wishX = -sinY * fwd + cosY * side;
    let wishZ = -cosY * fwd - sinY * side;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 1) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    const sprint = input.isDown('ShiftLeft') || input.isDown('ShiftRight');
    const speed = sprint ? p.sprintSpeed : p.walkSpeed;
    const accel = (this.grounded ? p.groundAccel : p.airAccel) * dt;
    const newVx = approach(v.x, wishX * speed, accel);
    const newVz = approach(v.z, wishZ * speed, accel);

    let vy = v.y;
    if (this.grounded && input.consumePress('Space')) vy = p.jumpSpeed;
    this.body.setLinvel({ x: newVx, y: vy, z: newVz }, true);

    // Stride phase drives arm bob and footstep events at half-cycle boundaries.
    this.speedH = Math.hypot(newVx, newVz);
    if (this.grounded && this.speedH > CONFIG.arms.movingSpeedThreshold) {
      const prev = this.stridePhase;
      this.stridePhase += ((this.speedH * dt) / p.strideLength) * Math.PI * 2;
      if (Math.floor(prev / Math.PI) !== Math.floor(this.stridePhase / Math.PI)) {
        this.ctx.events.emit('player:footstep', { speed: this.speedH });
      }
    }
  }

  update(dt: number, _alpha: number): void {
    const p = CONFIG.player;
    const cam = this.ctx.camera;

    const { dx, dy } = this.ctx.input.consumeMouseDelta();
    this.yawDelta = -dx * p.mouseSensitivity;
    this.pitchDelta = -dy * p.mouseSensitivity;
    this.yaw += this.yawDelta;
    const clampRad = THREE.MathUtils.degToRad(p.pitchClampDeg);
    this.pitch = THREE.MathUtils.clamp(this.pitch + this.pitchDelta, -clampRad, clampRad);

    tmpEuler.set(this.pitch, this.yaw, 0);
    cam.quaternion.setFromEuler(tmpEuler);

    const eyeOffset = p.eyeHeight - (p.capsuleHalfHeight + p.capsuleRadius);
    cam.position.set(
      this.followTarget.position.x,
      this.followTarget.position.y + eyeOffset,
      this.followTarget.position.z,
    );

    if (this.shakeTimer > 0) {
      this.shakeTimer -= dt;
      const f = Math.max(0, this.shakeTimer / CONFIG.catch.shakeDurationSec);
      const a = this.shakeStrength * f;
      cam.position.x += (Math.random() * 2 - 1) * a;
      cam.position.y += (Math.random() * 2 - 1) * a;
    }

    let dribble: { height01: number; camPos: THREE.Vector3 } | undefined;
    if (this.dribble) {
      // Manual world->camera transform; the camera's matrixWorld may be a
      // frame stale at this point in update().
      this.invQuat.copy(cam.quaternion).invert();
      this.dribbleCam.copy(this.dribble.world).sub(cam.position).applyQuaternion(this.invQuat);
      dribble = { height01: this.dribble.height01, camPos: this.dribbleCam };
    }

    this.arms.update(dt, {
      speedH: this.speedH,
      grounded: this.grounded,
      stridePhase: this.stridePhase,
      yawDelta: this.yawDelta,
      pitchDelta: this.pitchDelta,
      ...(dribble ? { dribble } : {}),
    });
  }

  /** Set by Possession while dribbling; null otherwise. */
  dribble: { height01: number; world: THREE.Vector3 } | null = null;
  /** Seconds spent standing still while dribbling — defenders feed on this. */
  idleDribbleSec = 0;
  private readonly dribbleCam = new THREE.Vector3();
  private readonly invQuat = new THREE.Quaternion();
  private shakeTimer = 0;
  private shakeStrength = 0;

  get yawAngle(): number {
    return this.yaw;
  }

  get isGrounded(): boolean {
    return this.grounded;
  }

  get horizontalSpeed(): number {
    return this.speedH;
  }

  /** Physics-step capsule center (use in fixedUpdate; camera is interpolated). */
  physicsPosition(out: THREE.Vector3): THREE.Vector3 {
    const t = this.body.translation();
    return out.set(t.x, t.y, t.z);
  }

  linearVelocity(out: THREE.Vector3): THREE.Vector3 {
    const v = this.body.linvel();
    return out.set(v.x, v.y, v.z);
  }

  /** Small decaying camera shake (catch impact, landings). */
  addShake(strength: number): void {
    this.shakeStrength = strength;
    this.shakeTimer = CONFIG.catch.shakeDurationSec;
  }

  /** World-space eye position (gameplay queries: shooting, catching). */
  eyePosition(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.ctx.camera.position);
  }

  /** World-space look direction. */
  lookDirection(out: THREE.Vector3): THREE.Vector3 {
    return this.ctx.camera.getWorldDirection(out);
  }
}

function approach(cur: number, target: number, maxDelta: number): number {
  const d = target - cur;
  if (Math.abs(d) <= maxDelta) return target;
  return cur + Math.sign(d) * maxDelta;
}
