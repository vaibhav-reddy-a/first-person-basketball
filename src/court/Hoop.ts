import * as RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { CONFIG } from '../config';
import type { EngineContext, GameSystem } from '../engine/types';

/**
 * Backboard + stanchion visuals and colliders, the rim (visual torus + a ring
 * of sphere colliders with matching radii), the visual net, and the score
 * sensors (wired up for scoring logic in M4).
 *
 * Rim collider centers sit at rimInnerRadius + rimTubeRadius — the tube
 * centerline of a torus whose *opening* is rimInnerRadius. The visual torus
 * uses the same two values, so what you see is exactly what the ball hits.
 */
export class Hoop implements GameSystem {
  init(ctx: EngineContext): void {
    const h = CONFIG.hoop;
    const rimCenter = new THREE.Vector3(0, h.rimHeight, h.rimCenterZ);
    const faceZ = h.rimCenterZ - h.boardFaceOffset; // backboard front face
    const boardCenterY = h.boardBottomY + h.boardHeight / 2;
    const ringRadius = h.rimInnerRadius + h.rimTubeRadius;

    // ---- Visuals ----
    const group = new THREE.Group();

    const boardMesh = new THREE.Mesh(
      new THREE.BoxGeometry(h.boardWidth, h.boardHeight, h.boardThickness),
      new THREE.MeshStandardMaterial({ color: 0xf2f4f5, roughness: 0.4 }),
    );
    boardMesh.position.set(0, boardCenterY, faceZ - h.boardThickness / 2);
    boardMesh.castShadow = true;
    group.add(boardMesh);

    // Shooter's square: 0.59 × 0.45, bottom edge level with the rim.
    const sqMat = new THREE.MeshStandardMaterial({ color: 0xd14b1f, roughness: 0.5 });
    const sqW = 0.59;
    const sqH = 0.45;
    const sqT = 0.02;
    const sqZ = faceZ + 0.004;
    const sqCY = h.rimHeight + sqH / 2;
    const sqParts: Array<[number, number, number, number]> = [
      [sqW, sqT, 0, h.rimHeight], // bottom
      [sqW, sqT, 0, h.rimHeight + sqH], // top
      [sqT, sqH + sqT, -sqW / 2, sqCY], // left
      [sqT, sqH + sqT, sqW / 2, sqCY], // right
    ];
    for (const [w, ht, x, y] of sqParts) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, ht, 0.008), sqMat);
      bar.position.set(x, y, sqZ);
      group.add(bar);
    }

    const rimMesh = new THREE.Mesh(
      new THREE.TorusGeometry(ringRadius, h.rimTubeRadius, 10, 40),
      new THREE.MeshStandardMaterial({ color: 0xe04e1a, roughness: 0.35, metalness: 0.5 }),
    );
    rimMesh.rotation.x = Math.PI / 2;
    rimMesh.position.copy(rimCenter);
    rimMesh.castShadow = true;
    group.add(rimMesh);

    const net = makeNet();
    net.position.set(rimCenter.x, rimCenter.y - h.rimTubeRadius, rimCenter.z);
    group.add(net);

    // Stanchion: vertical pole behind the baseline plus a horizontal arm.
    const poleZ = -0.5;
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x444b52, roughness: 0.6 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3.8, 12), poleMat);
    pole.position.set(0, 1.9, poleZ);
    pole.castShadow = true;
    group.add(pole);
    const armLen = faceZ - h.boardThickness - poleZ;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, armLen), poleMat);
    arm.position.set(0, 3.4, poleZ + armLen / 2);
    group.add(arm);

    ctx.scene.add(group);

    // ---- Colliders (one fixed body, absolute offsets) ----
    const body = ctx.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());

    const boardDesc = RAPIER.ColliderDesc.cuboid(
      h.boardWidth / 2,
      h.boardHeight / 2,
      h.boardThickness / 2,
    )
      .setTranslation(0, boardCenterY, faceZ - h.boardThickness / 2)
      .setRestitution(h.boardRestitution)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
      .setFriction(h.boardFriction);
    ctx.physics.tag(ctx.world.createCollider(boardDesc, body), 'backboard');

    const poleDesc = RAPIER.ColliderDesc.cylinder(1.9, 0.07)
      .setTranslation(0, 1.9, poleZ)
      .setRestitution(h.boardRestitution)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
      .setFriction(h.boardFriction);
    ctx.physics.tag(ctx.world.createCollider(poleDesc, body), 'backboard');

    // Rim: ring of small spheres approximating the torus tube.
    for (let i = 0; i < h.rimColliderCount; i += 1) {
      const a = (i / h.rimColliderCount) * Math.PI * 2;
      const desc = RAPIER.ColliderDesc.ball(h.rimTubeRadius)
        .setTranslation(
          rimCenter.x + ringRadius * Math.cos(a),
          rimCenter.y,
          rimCenter.z + ringRadius * Math.sin(a),
        )
        .setRestitution(h.rimRestitution)
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setFriction(h.rimFriction);
      ctx.physics.tag(ctx.world.createCollider(desc, body), 'rim');
    }

    // Score sensors: crossing top then bottom while descending = made basket (M4).
    const topDesc = RAPIER.ColliderDesc.cylinder(0.02, h.scoreSensorRadius)
      .setTranslation(rimCenter.x, rimCenter.y + h.scoreSensorTopOffset, rimCenter.z)
      .setSensor(true);
    ctx.physics.tag(ctx.world.createCollider(topDesc, body), 'scoreTop');
    const bottomDesc = RAPIER.ColliderDesc.cylinder(0.02, h.scoreSensorRadius)
      .setTranslation(rimCenter.x, rimCenter.y - h.scoreSensorBottomOffset, rimCenter.z)
      .setSensor(true);
    ctx.physics.tag(ctx.world.createCollider(bottomDesc, body), 'scoreBottom');
  }

  fixedUpdate(_dt: number): void {}

  update(_dt: number, _alpha: number): void {}
}

/** Diamond-lattice net from line segments. Visual only. */
function makeNet(): THREE.LineSegments {
  const h = CONFIG.hoop;
  const s = h.netStrands;
  const midRadius = (h.rimInnerRadius + h.netBottomRadius) / 2;
  const rings = {
    top: { r: h.rimInnerRadius, y: 0, off: 0 },
    mid: { r: midRadius, y: -h.netDepth * 0.45, off: 0.5 },
    bot: { r: h.netBottomRadius, y: -h.netDepth, off: 0 },
  };

  const verts: number[] = [];
  const push = (
    a: { r: number; y: number; off: number },
    ia: number,
    b: { r: number; y: number; off: number },
    ib: number,
  ) => {
    const aa = ((ia + a.off) / s) * Math.PI * 2;
    const ab = ((ib + b.off) / s) * Math.PI * 2;
    verts.push(
      a.r * Math.cos(aa), a.y, a.r * Math.sin(aa),
      b.r * Math.cos(ab), b.y, b.r * Math.sin(ab),
    );
  };

  for (let i = 0; i < s; i += 1) {
    push(rings.top, i, rings.mid, i);
    push(rings.top, i + 1, rings.mid, i);
    push(rings.mid, i, rings.bot, i);
    push(rings.mid, i, rings.bot, i + 1);
    push(rings.bot, i, rings.bot, i + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  return new THREE.LineSegments(
    geo,
    new THREE.LineBasicMaterial({ color: 0xeeeeee, transparent: true, opacity: 0.9 }),
  );
}
