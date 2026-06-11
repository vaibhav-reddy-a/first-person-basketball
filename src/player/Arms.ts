import * as THREE from 'three';
import { CONFIG } from '../config';
import type { EngineContext } from '../engine/types';
import { solveArm } from './ArmIK';
import { isClip, POSES, sampleClip } from './ArmPoses';
import type { Pose, PoseClip, PoseName } from './ArmPoses';

export interface ArmsFrameInput {
  speedH: number;
  grounded: boolean;
  /** Stride phase in radians, advanced by the controller at fixed rate. */
  stridePhase: number;
  /** Look deltas this frame (radians) — drive the rotational lag. */
  yawDelta: number;
  pitchDelta: number;
  /** Present while auto-dribbling: ball height 0..1 + camera-space position. */
  dribble?: { height01: number; camPos: THREE.Vector3 };
}

/** One visual arm: joint spheres + limb cylinders + a box hand, posed by IK. */
class ArmRig {
  readonly shoulder: THREE.Vector3;
  private readonly side: -1 | 1;
  private readonly elbow = new THREE.Vector3();
  private readonly handPos = new THREE.Vector3();
  private readonly upper: THREE.Mesh;
  private readonly fore: THREE.Mesh;
  private readonly elbowJoint: THREE.Mesh;
  private readonly hand: THREE.Mesh;
  private readonly dir = new THREE.Vector3();
  private static readonly UP = new THREE.Vector3(0, 1, 0);
  private static readonly tmpQ = new THREE.Quaternion();

  constructor(parent: THREE.Object3D, side: -1 | 1) {
    const a = CONFIG.arms;
    this.side = side;
    this.shoulder = new THREE.Vector3(side * a.shoulder.x, a.shoulder.y, a.shoulder.z);

    const jersey = new THREE.MeshStandardMaterial({ color: 0x2f5fd0, roughness: 0.8 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xd9a06b, roughness: 0.7 });

    // Unit-length cylinders along +Y, scaled to the live joint distance.
    this.upper = new THREE.Mesh(new THREE.CylinderGeometry(a.limbRadius, a.limbRadius * 0.9, 1, 10), jersey);
    this.fore = new THREE.Mesh(new THREE.CylinderGeometry(a.limbRadius * 0.9, a.limbRadius * 0.75, 1, 10), skin);
    this.elbowJoint = new THREE.Mesh(new THREE.SphereGeometry(a.limbRadius * 0.95, 10, 8), skin);
    // Long axis along the bone (local Y) so the hand continues the forearm.
    this.hand = new THREE.Mesh(
      new THREE.BoxGeometry(a.handSize, a.handSize * 1.25, a.handSize * 0.5),
      skin,
    );
    for (const m of [this.upper, this.fore, this.elbowJoint, this.hand]) {
      m.castShadow = false;
      parent.add(m);
    }
  }

  pose(handTarget: THREE.Vector3, pole: THREE.Vector3): void {
    const a = CONFIG.arms;
    solveArm(this.shoulder, handTarget, pole, a.upperArmLength, a.forearmLength, this.elbow, this.handPos);
    this.placeSegment(this.upper, this.shoulder, this.elbow);
    this.placeSegment(this.fore, this.elbow, this.handPos);
    this.elbowJoint.position.copy(this.elbow);
    this.dir.subVectors(this.handPos, this.elbow).normalize();
    // Hand extends past the wrist along the forearm, twisted palm-inward.
    this.hand.position.copy(this.handPos).addScaledVector(this.dir, a.handSize * 0.5);
    this.hand.quaternion.setFromUnitVectors(ArmRig.UP, this.dir);
    ArmRig.tmpQ.setFromAxisAngle(this.dir, this.side * 0.5);
    this.hand.quaternion.premultiply(ArmRig.tmpQ);
  }

  private placeSegment(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3): void {
    mesh.position.addVectors(from, to).multiplyScalar(0.5);
    this.dir.subVectors(to, from);
    const len = Math.max(1e-4, this.dir.length());
    mesh.scale.set(1, len, 1);
    mesh.quaternion.setFromUnitVectors(ArmRig.UP, this.dir.multiplyScalar(1 / len));
  }
}

/**
 * The procedural arms system: pose FSM with spring blending, layered with
 * walk bob, look lag, and idle breathing. Purely visual (runs in update());
 * clip events ('release'/'attach') are surfaced via the playClip callback for
 * gameplay to act on.
 */
export class Arms {
  private readonly rigRoot = new THREE.Group();
  private left!: ArmRig;
  private right!: ArmRig;

  private state: PoseName = 'IDLE';
  private clipTime = 0;
  private onClipEvent: ((event: string) => void) | null = null;

  // Spring-blended live targets.
  private readonly curL = new THREE.Vector3();
  private readonly curR = new THREE.Vector3();
  private readonly velL = new THREE.Vector3();
  private readonly velR = new THREE.Vector3();
  private readonly targetL = new THREE.Vector3();
  private readonly targetR = new THREE.Vector3();
  private readonly poleL = new THREE.Vector3();
  private readonly poleR = new THREE.Vector3();

  private lagYaw = 0;
  private lagYawVel = 0;
  private lagPitch = 0;
  private lagPitchVel = 0;
  private breathePhase = 0;

  private readonly tmpDribble = new THREE.Vector3();
  private readonly samplePose: Pose = {
    left: { hand: [0, 0, 0], pole: [0, 0, 0] },
    right: { hand: [0, 0, 0], pole: [0, 0, 0] },
  };

  init(ctx: EngineContext): void {
    ctx.camera.add(this.rigRoot);
    this.left = new ArmRig(this.rigRoot, -1);
    this.right = new ArmRig(this.rigRoot, 1);
    const idle = POSES.IDLE as Pose;
    this.curL.fromArray(idle.left.hand);
    this.curR.fromArray(idle.right.hand);
  }

  get poseName(): PoseName {
    return this.state;
  }

  /** Switch to a static pose state. Ignored mid-clip (clips run to completion). */
  setState(name: PoseName): void {
    if (isClip(POSES[this.state])) return;
    if (isClip(POSES[name])) {
      this.playClip(name);
      return;
    }
    this.state = name;
  }

  /** Start an action clip. Events on keys fire through onEvent exactly once. */
  playClip(name: PoseName, onEvent?: (event: string) => void): void {
    if (!isClip(POSES[name])) return;
    this.state = name;
    this.clipTime = 0;
    this.onClipEvent = onEvent ?? null;
  }

  update(dt: number, f: ArmsFrameInput): void {
    const a = CONFIG.arms;

    // FSM: locomotion states swap freely; clips advance and auto-exit.
    const def = POSES[this.state];
    if (isClip(def)) {
      this.advanceClip(def, dt);
    } else {
      if (this.state === 'IDLE' || this.state === 'MOVING') {
        this.state = f.speedH > a.movingSpeedThreshold ? 'MOVING' : 'IDLE';
      }
      const p = POSES[this.state] as Pose;
      this.copyPose(p);
    }

    this.targetL.fromArray(this.samplePose.left.hand);
    this.targetR.fromArray(this.samplePose.right.hand);
    this.poleL.fromArray(this.samplePose.left.pole);
    this.poleR.fromArray(this.samplePose.right.pole);

    // Layer: dribble hand-sync. Through the upper part of the bounce the
    // right hand is glued to the ball's top (real contact); below that it
    // follows through downward off the stance pose.
    if (f.dribble && this.state === 'HOLDING') {
      const contact = smoothstep01((f.dribble.height01 - 0.45) / 0.4);
      if (contact > 0) {
        this.tmpDribble
          .copy(f.dribble.camPos)
          .setY(f.dribble.camPos.y + CONFIG.ball.radius + 0.02);
        this.targetR.lerp(this.tmpDribble, contact);
      } else {
        this.targetR.y += (f.dribble.height01 - 0.5) * CONFIG.possession.handSyncAmp;
      }
    }

    // Layer: walk bob — opposite phase per hand, double-frequency vertical.
    const bobMul = f.dribble ? 0.5 : 1;
    const bobStrength =
      Math.min(1, f.speedH / CONFIG.player.walkSpeed) * (f.grounded ? 1 : 0.25) * bobMul;
    const bx = Math.sin(f.stridePhase) * a.bobAmpX * bobStrength;
    const by = Math.abs(Math.sin(f.stridePhase)) * a.bobAmpY * bobStrength;
    this.targetL.x += bx;
    this.targetR.x += bx;
    this.targetL.y += by - Math.sin(f.stridePhase) * a.bobAmpY * 0.3 * bobStrength;
    this.targetR.y += by + Math.sin(f.stridePhase) * a.bobAmpY * 0.3 * bobStrength;

    // Layer: idle breathing.
    this.breathePhase += dt * a.breatheHz * Math.PI * 2;
    const breathe = Math.sin(this.breathePhase) * a.breatheAmp * (1 - bobStrength);
    this.targetL.y += breathe;
    this.targetR.y += breathe;

    // Spring-blend live targets toward the layered pose targets.
    springTo(this.curL, this.velL, this.targetL, a.poseSpringOmega, dt);
    springTo(this.curR, this.velR, this.targetR, a.poseSpringOmega, dt);

    // Layer: rotational lag — the rig trails look deltas on a damped spring.
    this.lagYaw -= f.yawDelta * a.lagTrail;
    this.lagPitch -= f.pitchDelta * a.lagTrail;
    this.lagYawVel += (-a.lagStiffness * this.lagYaw - a.lagDamping * this.lagYawVel) * dt;
    this.lagPitchVel += (-a.lagStiffness * this.lagPitch - a.lagDamping * this.lagPitchVel) * dt;
    this.lagYaw = THREE.MathUtils.clamp(this.lagYaw + this.lagYawVel * dt, -a.lagYawMax, a.lagYawMax);
    this.lagPitch = THREE.MathUtils.clamp(this.lagPitch + this.lagPitchVel * dt, -a.lagPitchMax, a.lagPitchMax);
    this.rigRoot.rotation.set(this.lagPitch, this.lagYaw, this.lagYaw * 0.35);

    this.left.pose(this.curL, this.poleL);
    this.right.pose(this.curR, this.poleR);
  }

  private advanceClip(clip: PoseClip, dt: number): void {
    const prevT = this.clipTime / clip.duration;
    this.clipTime += dt;
    const t = Math.min(1, this.clipTime / clip.duration);
    const event = sampleClip(clip, t, prevT, this.samplePose);
    if (event && this.onClipEvent) this.onClipEvent(event);
    if (t >= 1) {
      this.state = clip.next;
      this.onClipEvent = null;
      this.copyPose(POSES[this.state] as Pose);
    }
  }

  private copyPose(p: Pose): void {
    const s = this.samplePose;
    s.left.hand = [...p.left.hand];
    s.left.pole = [...p.left.pole];
    s.right.hand = [...p.right.hand];
    s.right.pole = [...p.right.pole];
  }
}

/** Semi-implicit critically damped spring: x'' = ω²(target − x) − 2ωx'. */
function smoothstep01(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}

function springTo(
  cur: THREE.Vector3,
  vel: THREE.Vector3,
  target: THREE.Vector3,
  omega: number,
  dt: number,
): void {
  vel.x += (omega * omega * (target.x - cur.x) - 2 * omega * vel.x) * dt;
  vel.y += (omega * omega * (target.y - cur.y) - 2 * omega * vel.y) * dt;
  vel.z += (omega * omega * (target.z - cur.z) - 2 * omega * vel.z) * dt;
  cur.addScaledVector(vel, dt);
}
