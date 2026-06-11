import * as RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { CONFIG } from '../config';
import type { InterpolatedBody } from '../engine/physics';
import type { ActorId, EngineContext, GameSystem, Surface, Vec3Like } from '../engine/types';
import { solveShot } from './shotSolver';

const DEG2RAD = Math.PI / 180;

export type BallState = 'FREE' | 'HELD' | 'IN_FLIGHT';

/** The frozen contract other modules use to interact with the ball. */
export interface BallApi {
  readonly state: BallState;
  readonly holder: ActorId | null;
  position(): THREE.Vector3;
  velocity(): THREE.Vector3;
  tryGrab(holder: ActorId): boolean;
  setHeldTransform(pos: Vec3Like): void;
  launch(vel: Vec3Like, spin: Vec3Like, kind: 'shot' | 'pass', by: ActorId, flightTime?: number): void;
}

export class Ball implements GameSystem, BallApi {
  private ctx!: EngineContext;
  private body!: RAPIER.RigidBody;
  private collider!: RAPIER.Collider;
  private ib!: InterpolatedBody;

  private stateValue: BallState = 'FREE';
  private holderValue: ActorId | null = null;
  private lastLauncher: ActorId | null = null;
  private grabGraceTimer = 0;

  private readonly preStepVel = new THREE.Vector3();
  private bounceCooldown = 0;
  private respawnTimer = -1;

  get state(): BallState {
    return this.stateValue;
  }

  get holder(): ActorId | null {
    return this.holderValue;
  }

  init(ctx: EngineContext): void {
    this.ctx = ctx;
    const b = CONFIG.ball;

    const mesh = this.buildMesh();
    ctx.scene.add(mesh);

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(b.spawn.x, b.spawn.y, b.spawn.z)
      .setLinearDamping(b.linearDamping)
      .setAngularDamping(b.angularDamping)
      .setCcdEnabled(true); // rim tube is 4.2cm; a fast ball moves ~17cm/step
    this.body = ctx.world.createRigidBody(bodyDesc);

    const colliderDesc = RAPIER.ColliderDesc.ball(b.radius)
      .setMass(b.mass)
      .setRestitution(b.restitution)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Average)
      .setFriction(b.friction);
    this.collider = ctx.world.createCollider(colliderDesc, this.body);

    ctx.physics.tag(this.collider, 'ball');
    ctx.physics.onCollisionStart(this.collider, (other) => this.onContact(other));
    this.ib = ctx.physics.register(this.body, mesh);

    ctx.events.on('ball:outOfBounds', () => {
      if (this.respawnTimer < 0 && this.stateValue !== 'HELD') {
        this.respawnTimer = CONFIG.oob.respawnDelaySec;
      }
    });
  }

  fixedUpdate(dt: number): void {
    if (this.bounceCooldown > 0) this.bounceCooldown -= 1;
    if (this.grabGraceTimer > 0) this.grabGraceTimer -= dt;

    const lv = this.body.linvel();
    this.preStepVel.set(lv.x, lv.y, lv.z);

    if (this.respawnTimer >= 0) {
      this.respawnTimer -= dt;
      if (this.respawnTimer < 0) this.respawnAt(CONFIG.oob.respawn);
    }

    // M1 debug keys: R = reset drop, G = perfect solver toss from the FT line.
    if (this.ctx.input.consumePress('KeyR')) this.respawnAt(CONFIG.ball.spawn);
    if (this.ctx.input.consumePress('KeyG')) this.debugToss();
  }

  update(_dt: number, _alpha: number): void {}

  position(): THREE.Vector3 {
    const t = this.body.translation();
    return new THREE.Vector3(t.x, t.y, t.z);
  }

  velocity(): THREE.Vector3 {
    const v = this.body.linvel();
    return new THREE.Vector3(v.x, v.y, v.z);
  }

  tryGrab(holder: ActorId): boolean {
    if (this.stateValue === 'HELD') return false;
    if (holder === this.lastLauncher && this.grabGraceTimer > 0) return false;
    this.stateValue = 'HELD';
    this.holderValue = holder;
    this.respawnTimer = -1;
    this.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    // A kinematic ball would shove the dynamic player capsule on contact.
    this.collider.setSensor(true);
    this.ctx.events.emit('ball:grabbed', { holder });
    return true;
  }

  setHeldTransform(pos: Vec3Like): void {
    if (this.stateValue !== 'HELD') return;
    this.body.setNextKinematicTranslation(pos);
  }

  launch(
    vel: Vec3Like,
    spin: Vec3Like,
    kind: 'shot' | 'pass',
    by: ActorId,
    flightTime = 0,
  ): void {
    if (this.body.bodyType() !== RAPIER.RigidBodyType.Dynamic) {
      this.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    }
    this.collider.setSensor(false);
    this.stateValue = 'IN_FLIGHT';
    this.holderValue = null;
    this.lastLauncher = by;
    this.grabGraceTimer = CONFIG.ball.selfGrabGraceSec;
    this.body.setLinvel(vel, true);
    this.body.setAngvel(spin, true);
    this.ctx.events.emit('ball:released', { kind, by, flightTime });
  }

  private onContact(otherHandle: number): void {
    const tag = this.ctx.physics.tagOf(otherHandle);
    if (tag !== 'floor' && tag !== 'rim' && tag !== 'backboard') return;

    if (tag === 'floor' && this.stateValue === 'IN_FLIGHT') this.stateValue = 'FREE';

    if (this.bounceCooldown <= 0) {
      const speed =
        tag === 'floor' ? Math.abs(this.preStepVel.y) : this.preStepVel.length();
      if (speed >= CONFIG.ball.bounceEventMinSpeed) {
        this.ctx.events.emit('ball:bounce', { impactSpeed: speed, surface: tag as Surface });
        this.bounceCooldown = CONFIG.ball.bounceEventCooldownTicks;
      }
    }
  }

  private respawnAt(pos: Vec3Like): void {
    if (this.body.bodyType() !== RAPIER.RigidBodyType.Dynamic) {
      this.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    }
    this.collider.setSensor(false);
    this.stateValue = 'FREE';
    this.holderValue = null;
    this.respawnTimer = -1;
    this.body.setTranslation(pos, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.ib.teleport();
    this.ctx.events.emit('ball:respawned', { position: { ...pos } });
  }

  /** G key: a zero-error solver shot from the FT line — rim/CCD verification. */
  private debugToss(): void {
    if (this.stateValue === 'HELD') return;
    const s = CONFIG.shot;
    const release = CONFIG.debug.tossRelease;
    const rim = { x: 0, y: CONFIG.hoop.rimHeight, z: CONFIG.hoop.rimCenterZ };

    const dx = rim.x - release.x;
    const dz = rim.z - release.z;
    const d = Math.hypot(dx, dz) || 1;
    const ux = dx / d;
    const uz = dz / d;
    const target = {
      x: rim.x + ux * s.depthBias,
      y: rim.y + s.targetHeightEps,
      z: rim.z + uz * s.depthBias,
    };

    const sol = solveShot(release, target, s.launchAngleDeg * DEG2RAD, 9.81 * CONFIG.physics.gravityScale, {
      maxAngleRad: s.maxLaunchAngleDeg * DEG2RAD,
      descentMargin: s.descentMargin,
    });
    if (!sol.valid) return;

    this.respawnAt(release);
    // Backspin: rotation about û × ŷ so the top of the ball moves backward.
    const spin = {
      x: -uz * s.backspinRadPerSec,
      y: 0,
      z: ux * s.backspinRadPerSec,
    };
    this.launch(sol.velocity, spin, 'shot', 'player', sol.flightTime);
  }

  private buildMesh(): THREE.Group {
    const b = CONFIG.ball;
    const group = new THREE.Group();

    const sphere = new THREE.Mesh(
      new THREE.IcosahedronGeometry(b.radius, 2),
      new THREE.MeshStandardMaterial({ color: 0xd96f32, flatShading: true, roughness: 0.9 }),
    );
    sphere.castShadow = true;
    group.add(sphere);

    // Two great-circle seams so spin reads visually.
    const seamMat = new THREE.MeshStandardMaterial({ color: 0x3a2a1d, roughness: 0.9 });
    const seamA = new THREE.Mesh(new THREE.TorusGeometry(b.radius, 0.0035, 5, 40), seamMat);
    const seamB = seamA.clone();
    seamB.rotation.y = Math.PI / 2;
    group.add(seamA, seamB);

    return group;
  }
}
