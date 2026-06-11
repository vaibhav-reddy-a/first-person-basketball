import { CONFIG } from '../config';
import { solveShot } from './shotSolver';
import type { Vec3 } from './shotSolver';

const DEG2RAD = Math.PI / 180;

export interface ComputedShot {
  velocity: Vec3;
  spin: Vec3;
  flightTime: number;
  /** False when the solver had no proper solution (fallback toss used). */
  valid: boolean;
}

/**
 * The one shot pipeline, shared by player and bot: rim target with depth
 * bias, distance-based launch-angle curve, analytic solve, then the error
 * model — e drives a speed multiplier (depth), an angle delta (early=flat,
 * late=high) and gaussian lateral scatter. e=0 reproduces the analytic
 * make exactly. Includes the under-rim fallback toss (no solution exists).
 */
export function computeShot(
  release: Vec3,
  e: number,
  penalties: { moving?: boolean; airborne?: boolean } = {},
): ComputedShot {
  const s = CONFIG.shot;
  const g = 9.81 * CONFIG.physics.gravityScale;
  const { target, ux, uz, d } = rimTargetFrom(release);

  const theta = launchAngleFor(d) + s.angleErrorScaleDeg * DEG2RAD * e;
  const sol = solveShot(release, target, theta, g, {
    maxAngleRad: s.maxLaunchAngleDeg * DEG2RAD,
    descentMargin: s.descentMargin,
  });

  const degenerate = sol.velocity.x === 0 && sol.velocity.y === 0 && sol.velocity.z === 0;
  const vel = degenerate
    ? { x: ux * s.fallbackTossForward, y: s.fallbackTossUp, z: uz * s.fallbackTossForward }
    : sol.velocity;

  let vx = vel.x * (1 + s.speedErrorScale * e);
  let vy = vel.y * (1 + s.speedErrorScale * e);
  let vz = vel.z * (1 + s.speedErrorScale * e);

  const sigmaDeg =
    s.yawSigmaPerErrorDeg * Math.abs(e) +
    (penalties.moving ? s.yawSigmaMoveDeg : 0) +
    (penalties.airborne ? s.yawSigmaAirDeg : 0);
  if (sigmaDeg > 0) {
    const psi = gaussian() * sigmaDeg * DEG2RAD;
    const cos = Math.cos(psi);
    const sin = Math.sin(psi);
    const rx = vx * cos + vz * sin;
    vz = -vx * sin + vz * cos;
    vx = rx;
  }

  return {
    velocity: { x: vx, y: vy, z: vz },
    spin: { x: -uz * s.backspinRadPerSec, y: 0, z: ux * s.backspinRadPerSec },
    flightTime: sol.flightTime,
    valid: sol.valid && !degenerate,
  };
}

/** Rim aim point (depth-biased) plus the horizontal unit dir and distance. */
export function rimTargetFrom(P: Vec3): { target: Vec3; ux: number; uz: number; d: number } {
  const s = CONFIG.shot;
  const rim = { x: 0, y: CONFIG.hoop.rimHeight, z: CONFIG.hoop.rimCenterZ };
  const dx = rim.x - P.x;
  const dz = rim.z - P.z;
  const d = Math.hypot(dx, dz) || 1e-3;
  const ux = dx / d;
  const uz = dz / d;
  return {
    target: {
      x: rim.x + ux * s.depthBias,
      y: rim.y + s.targetHeightEps,
      z: rim.z + uz * s.depthBias,
    },
    ux,
    uz,
    d,
  };
}

export function launchAngleFor(d: number): number {
  const s = CONFIG.shot;
  const dN = Math.min(1, d / CONFIG.court.threePointRadius);
  return (s.launchAngleNearDeg + (s.launchAngleFarDeg - s.launchAngleNearDeg) * dN) * DEG2RAD;
}

/** Box-Muller standard normal. */
export function gaussian(): number {
  const u = 1 - Math.random();
  const v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
