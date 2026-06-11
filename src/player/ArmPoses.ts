/**
 * Pose data for the procedural first-person arms. All positions are in rig
 * space (camera space): +x right, +y up, -z forward. A pose is just hand
 * targets + pole hints per arm — the elbow comes from IK — so adding a pose
 * is adding one record entry.
 *
 * Action states are PoseClips: normalized keys (t in 0..1) blended with
 * smoothstep. A key may carry an event name; Arms fires it via the callback
 * passed to playClip (used in M4+ for ball release/attach timing).
 */

export type PoseName =
  | 'IDLE'
  | 'MOVING'
  | 'HOLDING'
  | 'READY_TO_CATCH'
  | 'CATCHING'
  | 'SHOOTING'
  | 'PASSING';

export interface ArmTarget {
  hand: [number, number, number];
  pole: [number, number, number];
}

export interface Pose {
  left: ArmTarget;
  right: ArmTarget;
}

export interface PoseKey {
  t: number;
  pose: Pose;
  event?: string;
}

export interface PoseClip {
  duration: number; // seconds
  keys: PoseKey[];
  /** Pose state to auto-transition into when the clip ends. */
  next: PoseName;
}

const POLE_R: [number, number, number] = [0.8, -0.55, -0.25];
const POLE_L: [number, number, number] = [-0.8, -0.55, -0.25];

function pose(
  lx: number, ly: number, lz: number,
  rx: number, ry: number, rz: number,
): Pose {
  return {
    left: { hand: [lx, ly, lz], pole: POLE_L },
    right: { hand: [rx, ry, rz], pole: POLE_R },
  };
}

const IDLE = pose(-0.26, -0.34, -0.5, 0.26, -0.34, -0.5);
const MOVING = pose(-0.24, -0.3, -0.46, 0.24, -0.3, -0.46);
// Possession stance: right hand low to the dribble side, left up as a guard.
const HOLDING = pose(-0.22, -0.26, -0.4, 0.32, -0.46, -0.3);
const READY = pose(-0.19, -0.12, -0.5, 0.19, -0.12, -0.5);

// Right-handed shot: dip, set at the forehead, extend up and forward.
// Exact feel is tuned in M4; the structure (and release timing key) lives here.
const SHOT_DIP = pose(-0.13, -0.36, -0.4, 0.13, -0.36, -0.4);
const SHOT_SET = pose(-0.08, -0.08, -0.38, 0.14, -0.06, -0.36);
const SHOT_RELEASE = pose(-0.16, 0.02, -0.45, 0.17, 0.2, -0.5);

const PASS_WIND = pose(-0.13, -0.3, -0.36, 0.13, -0.3, -0.36);
const PASS_EXTEND = pose(-0.15, -0.18, -0.6, 0.15, -0.18, -0.6);

export const POSES: Record<PoseName, Pose | PoseClip> = {
  IDLE,
  MOVING,
  HOLDING,
  READY_TO_CATCH: READY,
  CATCHING: {
    duration: 0.16,
    keys: [
      { t: 0, pose: READY },
      { t: 0.6, pose: HOLDING, event: 'attach' },
      { t: 1, pose: HOLDING },
    ],
    next: 'HOLDING',
  },
  SHOOTING: {
    duration: 0.42,
    keys: [
      { t: 0, pose: SHOT_DIP },
      { t: 0.55, pose: SHOT_SET },
      { t: 0.95, pose: SHOT_RELEASE, event: 'release' },
      { t: 1, pose: SHOT_RELEASE },
    ],
    next: 'IDLE',
  },
  PASSING: {
    duration: 0.24,
    keys: [
      { t: 0, pose: PASS_WIND },
      { t: 0.6, pose: PASS_EXTEND, event: 'release' },
      { t: 1, pose: PASS_EXTEND },
    ],
    next: 'IDLE',
  },
};

export function isClip(p: Pose | PoseClip): p is PoseClip {
  return 'keys' in p;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerpTarget(a: ArmTarget, b: ArmTarget, t: number, out: ArmTarget): void {
  for (let i = 0; i < 3; i += 1) {
    out.hand[i] = a.hand[i]! + (b.hand[i]! - a.hand[i]!) * t;
    out.pole[i] = a.pole[i]! + (b.pole[i]! - a.pole[i]!) * t;
  }
}

/**
 * Samples a clip at normalized time (0..1) into `out`. Returns the event name
 * if a key's event fires in the (prevT, t] window, else null.
 */
export function sampleClip(
  clip: PoseClip,
  t: number,
  prevT: number,
  out: Pose,
): string | null {
  let event: string | null = null;
  for (const k of clip.keys) {
    if (k.event && k.t > prevT && k.t <= t) event = k.event;
  }

  let a = clip.keys[0]!;
  let b = clip.keys[clip.keys.length - 1]!;
  for (let i = 0; i < clip.keys.length - 1; i += 1) {
    if (t >= clip.keys[i]!.t && t <= clip.keys[i + 1]!.t) {
      a = clip.keys[i]!;
      b = clip.keys[i + 1]!;
      break;
    }
  }
  const span = Math.max(1e-5, b.t - a.t);
  const f = smoothstep(clamp01((t - a.t) / span));
  lerpTarget(a.pose.left, b.pose.left, f, out.left);
  lerpTarget(a.pose.right, b.pose.right, f, out.right);
  return event;
}
