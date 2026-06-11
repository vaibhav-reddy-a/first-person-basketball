/**
 * Pure analytic ballistic solver. No engine imports — unit-testable in
 * isolation. Assumes zero air resistance (ball linear damping must be 0).
 *
 * From the trajectory equation  h = d·tanθ − g·d² / (2·v²·cos²θ):
 *   v = (d / cosθ) · √( g / (2·(d·tanθ − h)) )
 *
 * A real solution needs d·tanθ > h; a *descending* arrival (mandatory for
 * entering a rim) needs d·tanθ > 2h. If the requested angle is too flat for
 * that, it is raised just enough, clamped at maxAngleRad.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface ShotSolution {
  velocity: Vec3;
  flightTime: number;
  /** The angle actually used (may be raised above the requested one). */
  launchAngleRad: number;
  valid: boolean;
}

export interface SolveOptions {
  maxAngleRad?: number;
  /** Extra slack required in the descending-entry check (meters). */
  descentMargin?: number;
}

const INVALID: ShotSolution = {
  velocity: { x: 0, y: 0, z: 0 },
  flightTime: 0,
  launchAngleRad: 0,
  valid: false,
};

export function solveShot(
  release: Vec3,
  target: Vec3,
  launchAngleRad: number,
  gravity: number,
  opts?: SolveOptions,
): ShotSolution {
  const dx = target.x - release.x;
  const dz = target.z - release.z;
  const h = target.y - release.y;
  const d = Math.hypot(dx, dz);
  if (d < 1e-4 || gravity <= 0) return INVALID;

  const ux = dx / d;
  const uz = dz / d;
  const maxAngle = opts?.maxAngleRad ?? (72 * Math.PI) / 180;
  const margin = opts?.descentMargin ?? 0;

  // Raise the angle if needed so the ball arrives descending.
  let theta = launchAngleRad;
  const needed = Math.atan2(2 * h + margin, d);
  if (theta < needed) theta = needed + 0.02;
  if (theta > maxAngle) theta = maxAngle;

  const cos = Math.cos(theta);
  const tan = Math.tan(theta);
  const denom = d * tan - h;
  if (denom <= 0 || cos <= 0) return INVALID;

  const v = (d / cos) * Math.sqrt(gravity / (2 * denom));
  const flightTime = d / (v * cos);

  return {
    velocity: { x: v * cos * ux, y: v * Math.sin(theta), z: v * cos * uz },
    flightTime,
    launchAngleRad: theta,
    valid: d * tan > 2 * h,
  };
}
