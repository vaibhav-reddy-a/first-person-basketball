import * as RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { CONFIG } from '../config';

let rapierReady = false;

export async function initRapier(): Promise<void> {
  if (!rapierReady) {
    await RAPIER.init();
    rapierReady = true;
  }
}

/**
 * Pairs a Rapier rigidbody with a Three object. After each physics step the
 * transform is snapshotted; each render frame the object is set to
 * lerp(prev, curr, alpha) so visuals are smooth at any display refresh rate.
 */
export class InterpolatedBody {
  private readonly prevPos = new THREE.Vector3();
  private readonly currPos = new THREE.Vector3();
  private readonly prevRot = new THREE.Quaternion();
  private readonly currRot = new THREE.Quaternion();

  constructor(
    readonly body: RAPIER.RigidBody,
    readonly object: THREE.Object3D,
  ) {
    this.teleport();
  }

  snapshot(): void {
    this.prevPos.copy(this.currPos);
    this.prevRot.copy(this.currRot);
    const t = this.body.translation();
    const r = this.body.rotation();
    this.currPos.set(t.x, t.y, t.z);
    this.currRot.set(r.x, r.y, r.z, r.w);
  }

  /** Call after explicitly moving the body, to avoid an interpolation streak. */
  teleport(): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.currPos.set(t.x, t.y, t.z);
    this.currRot.set(r.x, r.y, r.z, r.w);
    this.prevPos.copy(this.currPos);
    this.prevRot.copy(this.currRot);
  }

  applyRender(alpha: number): void {
    this.object.position.lerpVectors(this.prevPos, this.currPos, alpha);
    this.object.quaternion.slerpQuaternions(this.prevRot, this.currRot, alpha);
  }
}

/**
 * Owns the Rapier world, collider tags (label lookup by handle), collision
 * callbacks, and the registry of interpolated bodies.
 */
export class PhysicsWorld {
  readonly world: RAPIER.World;
  private readonly eventQueue = new RAPIER.EventQueue(true);
  private readonly tags = new Map<number, string>();
  private readonly contactCbs = new Map<number, Set<(otherHandle: number) => void>>();
  private readonly interpolated: InterpolatedBody[] = [];

  constructor() {
    const g = 9.81 * CONFIG.physics.gravityScale;
    this.world = new RAPIER.World({ x: 0, y: -g, z: 0 });
    this.world.timestep = CONFIG.physics.fixedDt;
  }

  tag(collider: RAPIER.Collider, label: string): void {
    this.tags.set(collider.handle, label);
  }

  tagOf(handle: number): string | undefined {
    return this.tags.get(handle);
  }

  colliderPosition(handle: number): RAPIER.Vector3 | null {
    const c = this.world.getCollider(handle);
    return c ? c.translation() : null;
  }

  /** Fires on contact/intersection start. Works for solids and sensors. */
  onCollisionStart(collider: RAPIER.Collider, cb: (otherHandle: number) => void): void {
    collider.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
    let set = this.contactCbs.get(collider.handle);
    if (!set) {
      set = new Set();
      this.contactCbs.set(collider.handle, set);
    }
    set.add(cb);
  }

  register(body: RAPIER.RigidBody, object: THREE.Object3D): InterpolatedBody {
    const ib = new InterpolatedBody(body, object);
    this.interpolated.push(ib);
    return ib;
  }

  step(): void {
    this.world.step(this.eventQueue);
    this.eventQueue.drainCollisionEvents((h1, h2, started) => {
      if (!started) return;
      this.contactCbs.get(h1)?.forEach((cb) => cb(h2));
      this.contactCbs.get(h2)?.forEach((cb) => cb(h1));
    });
    for (const ib of this.interpolated) ib.snapshot();
  }

  applyRender(alpha: number): void {
    for (const ib of this.interpolated) ib.applyRender(alpha);
  }
}
