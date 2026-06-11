import * as THREE from 'three';
import { CONFIG } from '../config';
import type { BotBodyApi, BotPose } from './types';

// ── Visual-only constants (colors + proportions). Capsule dims and chest
// height come from CONFIG.bot; everything here is cosmetic. ──────────────────
const JERSEY = 0xe2552c; // warm red-orange — contrasts the player's blue
const SHORTS = 0x3d4148; // neutral charcoal
const SKIN = 0xd9a06b; // matches the player's arms
const SHOE = 0x26262b;
const EYE = 0x1d1d22;

/** Pose blending stiffness (rad/s) — critically damped, never snaps. */
const POSE_OMEGA = 10;
/** Jog layer fades in across speedH 0.3 → 0.9 m/s. */
const JOG_MIN_SPEED = 0.3;
const JOG_FADE = 0.6;
/** Meters of travel per full stride cycle. */
const STRIDE_LENGTH = 1.7;
/** speedH at which the jog swing reaches full amplitude. */
const JOG_REF_SPEED = 2.8;
const LEG_SWING_AMP = 0.55; // rad, hip swing at full speed
const KNEE_BEND_AMP = 0.95; // rad, swing-leg knee flexion
const ARM_PUMP_AMP = 0.5; // rad, shoulder pump at full speed
const WAVE_HZ = 2.3; // 'call' hand-wave frequency
const WAVE_AMP = 0.18; // rad, readable from 10m
const BREATHE_HZ = 0.32;
const BREATHE_AMP = 0.009; // m, idle torso rise/fall

/**
 * Blended joint channels. Shoulder x = forward raise, z = sideways raise
 * (positive z lifts the RIGHT arm out/up through its own side; mirrored sign
 * for the left). Elbow/hip values are forward bends; knee values are flexion
 * magnitudes (applied as backward bends). `lean` is forward torso lean,
 * `armSwing`/`wave` are layer weights blended like any other channel so the
 * jog pump and call wave fade in/out smoothly with pose changes.
 */
interface Channels {
  sLx: number;
  sLz: number;
  sRx: number;
  sRz: number;
  eL: number;
  eR: number;
  hL: number;
  hR: number;
  kL: number;
  kR: number;
  lean: number;
  armSwing: number;
  wave: number;
}

const CHANNEL_KEYS: readonly (keyof Channels)[] = [
  'sLx', 'sLz', 'sRx', 'sRz', 'eL', 'eR', 'hL', 'hR', 'kL', 'kR',
  'lean', 'armSwing', 'wave',
];

/** Target joint angles per pose (radians). Hands in 'hold'/'catch' land at
 * ~CONFIG.bot.chestHeight given the proportions below. */
const POSE_TARGETS: Record<BotPose, Channels> = {
  idle: {
    sLx: 0.06, sLz: -0.08, sRx: 0.06, sRz: 0.08, eL: 0.18, eR: 0.18,
    hL: 0, hR: 0, kL: 0.05, kR: 0.05, lean: 0.02, armSwing: 1, wave: 0,
  },
  jog: {
    sLx: 0.12, sLz: -0.06, sRx: 0.12, sRz: 0.06, eL: 1.35, eR: 1.35,
    hL: 0, hR: 0, kL: 0.15, kR: 0.15, lean: 0.1, armSwing: 1, wave: 0,
  },
  call: {
    // Right arm straight overhead, waving — the "pass me the ball" signal.
    sLx: 0.06, sLz: -0.08, sRx: 0, sRz: 2.95, eL: 0.18, eR: 0.08,
    hL: 0, hR: 0, kL: 0.05, kR: 0.05, lean: 0, armSwing: 0, wave: 1,
  },
  hold: {
    // Both hands meet in front of the chest, cradling the ball.
    sLx: 0.78, sLz: 0.3, sRx: 0.78, sRz: -0.3, eL: 1.15, eR: 1.15,
    hL: 0, hR: 0, kL: 0.05, kR: 0.05, lean: 0.03, armSwing: 0, wave: 0,
  },
  catch: {
    // Both arms reaching forward at chest height.
    sLx: 1.3, sLz: 0.14, sRx: 1.3, sRz: -0.14, eL: 0.22, eR: 0.22,
    hL: 0, hR: 0, kL: 0.08, kR: 0.08, lean: 0.06, armSwing: 0, wave: 0,
  },
  shoot: {
    // Quick jump-shot silhouette: both arms extended up and forward.
    sLx: 2.55, sLz: 0.16, sRx: 2.55, sRz: -0.16, eL: 0.35, eR: 0.35,
    hL: 0, hR: 0, kL: 0.1, kR: 0.1, lean: -0.07, armSwing: 0, wave: 0,
  },
};

/**
 * The bot's purely visual low-poly body. The Bot gameplay system owns
 * `group`'s position (at the FEET, y=0 on the floor) and yaw; everything here
 * is built as children. Forward is local −Z. Joints are pivot groups
 * (shoulders, elbows, hips, knees) rotated by spring-blended pose channels,
 * with a stride-phase jog cycle, call-wave and idle breathing layered on top.
 */
export class BotBody implements BotBodyApi {
  readonly group = new THREE.Group();

  private readonly torso: THREE.Group;
  private readonly shoulderL: THREE.Group;
  private readonly shoulderR: THREE.Group;
  private readonly elbowL: THREE.Group;
  private readonly elbowR: THREE.Group;
  private readonly hipL: THREE.Group;
  private readonly hipR: THREE.Group;
  private readonly kneeL: THREE.Group;
  private readonly kneeR: THREE.Group;
  private readonly hipY: number;

  private pose: BotPose = 'idle';
  private readonly cur: Channels = { ...POSE_TARGETS.idle };
  private readonly vel: Channels = {
    sLx: 0, sLz: 0, sRx: 0, sRz: 0, eL: 0, eR: 0,
    hL: 0, hR: 0, kL: 0, kR: 0, lean: 0, armSwing: 0, wave: 0,
  };
  private stridePhase = 0;
  private wavePhase = 0;
  private breathePhase = 0;

  constructor(jerseyColor: number = JERSEY) {
    // Skeleton heights derived from the bot capsule (total height = 1.8m at
    // default config) so the visual body matches the physical proportions.
    const totalH = 2 * (CONFIG.bot.capsuleHalfHeight + CONFIG.bot.capsuleRadius);
    const hipY = totalH * 0.51;
    const kneeY = totalH * 0.265;
    const ankleY = totalH * 0.045;
    const shoulderY = totalH * 0.79;
    const headR = totalH * 0.073;
    const shoulderX = totalH * 0.135;
    const hipX = totalH * 0.06;
    const upperArmLen = totalH * 0.155;
    const foreArmLen = totalH * 0.145;
    const thighLen = hipY - kneeY;
    const shinLen = kneeY - ankleY;
    const armR = totalH * 0.027;
    const legR = totalH * 0.036;
    this.hipY = hipY;

    const jersey = new THREE.MeshStandardMaterial({ color: jerseyColor, roughness: 0.8 });
    const shorts = new THREE.MeshStandardMaterial({ color: SHORTS, roughness: 0.85 });
    const skin = new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.7 });
    const shoe = new THREE.MeshStandardMaterial({ color: SHOE, roughness: 0.9 });
    const eye = new THREE.MeshStandardMaterial({ color: EYE, roughness: 0.5 });

    const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      parent.add(m);
      return m;
    };

    // Upper body group at the hips — breathing/lean pivot.
    this.torso = new THREE.Group();
    this.torso.position.y = hipY;
    this.group.add(this.torso);

    const torsoLen = shoulderY - hipY;
    const torsoR = totalH * 0.092;
    const chest = mesh(
      new THREE.CapsuleGeometry(torsoR, torsoLen + 0.08 - 2 * torsoR, 4, 10),
      jersey, this.torso,
    );
    chest.position.y = torsoLen * 0.5 + 0.02;

    const neck = mesh(new THREE.CylinderGeometry(armR * 1.1, armR * 1.1, 0.07, 8), skin, this.torso);
    neck.position.y = torsoLen + 0.045;

    const head = mesh(new THREE.SphereGeometry(headR, 14, 10), skin, this.torso);
    head.position.y = torsoLen + 0.07 + headR;
    for (const side of [-1, 1] as const) {
      const e = mesh(new THREE.SphereGeometry(headR * 0.14, 8, 6), eye, head);
      e.position.set(side * headR * 0.34, headR * 0.12, -headR * 0.84);
    }

    // Pelvis/shorts — a sibling of the torso so it stays put when leaning.
    const pelvis = mesh(new THREE.BoxGeometry(hipX * 2 + legR * 2.6, totalH * 0.1, legR * 3), shorts, this.group);
    pelvis.position.y = hipY - totalH * 0.02;

    // Limb builder: pivot group + unit bone scaled later isn't needed here —
    // segments hang along −Y from each pivot, same cylinder style as Arms.ts.
    const bone = (
      parent: THREE.Object3D, at: THREE.Vector3, len: number,
      rTop: number, rBot: number, mat: THREE.Material,
    ): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.copy(at);
      parent.add(pivot);
      const joint = mesh(new THREE.SphereGeometry(rTop * 1.15, 10, 8), mat, pivot);
      joint.position.y = 0;
      const seg = mesh(new THREE.CylinderGeometry(rTop, rBot, len, 10), mat, pivot);
      seg.position.y = -len * 0.5;
      return pivot;
    };
    const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

    // Arms: jersey sleeve upper, skin forearm, skin box hand.
    this.shoulderL = bone(this.torso, v(-shoulderX, torsoLen, 0), upperArmLen, armR, armR * 0.9, jersey);
    this.shoulderR = bone(this.torso, v(shoulderX, torsoLen, 0), upperArmLen, armR, armR * 0.9, jersey);
    this.elbowL = bone(this.shoulderL, v(0, -upperArmLen, 0), foreArmLen, armR * 0.9, armR * 0.75, skin);
    this.elbowR = bone(this.shoulderR, v(0, -upperArmLen, 0), foreArmLen, armR * 0.9, armR * 0.75, skin);
    for (const elbow of [this.elbowL, this.elbowR]) {
      const hand = mesh(new THREE.BoxGeometry(armR * 2.1, armR * 2.6, armR * 1.2), skin, elbow);
      hand.position.y = -foreArmLen - armR * 1.1;
    }

    // Legs: shorts-colored thigh, skin shin, shoe box pointing forward (−Z).
    this.hipL = bone(this.group, v(-hipX, hipY, 0), thighLen, legR, legR * 0.85, shorts);
    this.hipR = bone(this.group, v(hipX, hipY, 0), thighLen, legR, legR * 0.85, shorts);
    this.kneeL = bone(this.hipL, v(0, -thighLen, 0), shinLen, legR * 0.85, legR * 0.65, skin);
    this.kneeR = bone(this.hipR, v(0, -thighLen, 0), shinLen, legR * 0.85, legR * 0.65, skin);
    for (const knee of [this.kneeL, this.kneeR]) {
      const foot = mesh(new THREE.BoxGeometry(legR * 2.4, ankleY * 1.1, legR * 4.4), shoe, knee);
      foot.position.set(0, -shinLen - ankleY * 0.35, -legR * 1.2);
    }
  }

  setPose(pose: BotPose): void {
    this.pose = pose;
  }

  update(dt: number, speedH: number): void {
    const d = Math.min(dt, 0.05); // guard the springs against frame hitches

    // Critically-damped spring per channel toward the active pose targets.
    const target = POSE_TARGETS[this.pose];
    const c = this.cur;
    const vl = this.vel;
    for (const k of CHANNEL_KEYS) {
      vl[k] += (POSE_OMEGA * POSE_OMEGA * (target[k] - c[k]) - 2 * POSE_OMEGA * vl[k]) * d;
      c[k] += vl[k] * d;
    }

    // Jog layer: stride phase advances with horizontal speed.
    const jog = smoothstep01((speedH - JOG_MIN_SPEED) / JOG_FADE);
    if (jog > 0) {
      this.stridePhase += d * (speedH / STRIDE_LENGTH) * Math.PI * 2;
    }
    const swing = Math.min(1, speedH / JOG_REF_SPEED) * jog;
    const s = Math.sin(this.stridePhase);
    const legL = s * LEG_SWING_AMP * swing;
    const legR = -s * LEG_SWING_AMP * swing;
    const kneeL = Math.max(0, Math.sin(this.stridePhase + 0.8)) * KNEE_BEND_AMP * swing;
    const kneeR = Math.max(0, Math.sin(this.stridePhase + 0.8 + Math.PI)) * KNEE_BEND_AMP * swing;
    // Arms pump opposite-phase to their own-side leg, gated by armSwing so
    // signal poses ('call', 'hold', ...) keep their arms while legs jog.
    const pump = ARM_PUMP_AMP * swing * c.armSwing;
    const armL = -s * pump;
    const armR = s * pump;

    // Call-pose wave: small oscillation of the raised arm, always readable.
    this.wavePhase += d * WAVE_HZ * Math.PI * 2;
    const wave = Math.sin(this.wavePhase) * c.wave;

    // Idle breathing on the upper body, fading out while jogging.
    this.breathePhase += d * BREATHE_HZ * Math.PI * 2;
    const breathe = Math.sin(this.breathePhase) * BREATHE_AMP * (1 - jog);

    // Apply. Positive rotation.x swings a hanging limb toward local −Z
    // (forward); knees bend the opposite way.
    this.shoulderL.rotation.set(c.sLx + armL, 0, c.sLz);
    this.shoulderR.rotation.set(c.sRx + armR, 0, c.sRz + wave * WAVE_AMP);
    this.elbowL.rotation.x = c.eL;
    this.elbowR.rotation.x = c.eR + wave * 0.08;
    this.hipL.rotation.x = c.hL + legL;
    this.hipR.rotation.x = c.hR + legR;
    this.kneeL.rotation.x = -(c.kL + kneeL);
    this.kneeR.rotation.x = -(c.kR + kneeR);
    this.torso.rotation.x = -(c.lean + jog * 0.02) + breathe * 0.6;
    this.torso.position.y = this.hipY + breathe;
  }
}

function smoothstep01(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}
