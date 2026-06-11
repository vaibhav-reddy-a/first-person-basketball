import * as THREE from 'three';

const tmpN = new THREE.Vector3();
const tmpP = new THREE.Vector3();

/**
 * Analytic two-bone IK (law of cosines). Given shoulder S, desired hand H and
 * a pole hint (all in rig space), writes the elbow position to outElbow and
 * the reach-clamped hand position to outHand. Poses author hand targets only;
 * the elbow always lands somewhere natural.
 */
export function solveArm(
  shoulder: THREE.Vector3,
  hand: THREE.Vector3,
  pole: THREE.Vector3,
  upperLen: number,
  forearmLen: number,
  outElbow: THREE.Vector3,
  outHand: THREE.Vector3,
): void {
  tmpN.subVectors(hand, shoulder);
  let dist = tmpN.length();
  if (dist < 1e-5) {
    tmpN.set(0, -1, 0);
    dist = 1e-5;
  } else {
    tmpN.multiplyScalar(1 / dist);
  }
  const d = THREE.MathUtils.clamp(
    dist,
    Math.abs(upperLen - forearmLen) + 1e-3,
    upperLen + forearmLen - 1e-3,
  );

  outHand.copy(shoulder).addScaledVector(tmpN, d);

  // Distance from shoulder to the elbow circle along the S→H axis.
  const a = (upperLen * upperLen - forearmLen * forearmLen + d * d) / (2 * d);
  const r = Math.sqrt(Math.max(0, upperLen * upperLen - a * a));

  // Pole projected perpendicular to the S→H axis picks the elbow direction.
  tmpP.copy(pole).addScaledVector(tmpN, -pole.dot(tmpN));
  if (tmpP.lengthSq() < 1e-8) tmpP.set(0, -1, 0).addScaledVector(tmpN, -tmpN.dot(tmpP));
  tmpP.normalize();

  outElbow.copy(shoulder).addScaledVector(tmpN, a).addScaledVector(tmpP, r);
}
