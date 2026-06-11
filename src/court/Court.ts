import * as RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { CONFIG } from '../config';
import type { EngineContext, GameSystem } from '../engine/types';

/**
 * Floor (visual canvas-painted lines + collider), surrounding ground, and the
 * out-of-bounds sensor ring. The hoop lives in Hoop.ts.
 */
export class Court implements GameSystem {
  private ctx!: EngineContext;
  private oobPending = false;

  init(ctx: EngineContext): void {
    this.ctx = ctx;
    const c = CONFIG.court;
    const planeW = c.width + 2 * c.apron;
    const planeL = c.length + 2 * c.apron;
    const zMin = -c.apron;
    const centerZ = c.length / 2;

    // Dark ground far beyond the apron so the horizon isn't void.
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(160, 160),
      new THREE.MeshStandardMaterial({ color: 0x39414b, roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.02, centerZ);
    ground.receiveShadow = true;
    ctx.scene.add(ground);

    // Court surface with painted lines.
    const courtMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(planeW, planeL),
      new THREE.MeshStandardMaterial({ map: makeCourtTexture(), roughness: 0.85 }),
    );
    courtMesh.rotation.x = -Math.PI / 2;
    courtMesh.position.set(0, 0, centerZ);
    courtMesh.receiveShadow = true;
    ctx.scene.add(courtMesh);

    const body = ctx.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());

    // Floor collider, extending well past the apron; top face at y = 0.
    const floorDesc = RAPIER.ColliderDesc.cuboid(planeW / 2 + 6, 0.5, planeL / 2 + 6)
      .setTranslation(0, -0.5, centerZ)
      .setFriction(c.floorFriction)
      .setRestitution(c.floorRestitution)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Average);
    const floor = ctx.world.createCollider(floorDesc, body);
    ctx.physics.tag(floor, 'floor');

    // Out-of-bounds sensor ring beyond the apron, plus an under-floor catcher.
    const o = CONFIG.oob;
    const xEdge = planeW / 2 + o.sensorMargin;
    const zLo = zMin - o.sensorMargin;
    const zHi = c.length + c.apron + o.sensorMargin;
    const t = o.sensorThickness;
    const halfH = o.sensorHeight / 2;
    const halfZ = (zHi - zLo) / 2 + t;
    const sensors: Array<[number, number, number, number, number, number]> = [
      [t / 2, halfH, halfZ, xEdge + t / 2, halfH, centerZ], // +x side
      [t / 2, halfH, halfZ, -(xEdge + t / 2), halfH, centerZ], // -x side
      [xEdge + t, halfH, t / 2, 0, halfH, zHi + t / 2], // far end
      [xEdge + t, halfH, t / 2, 0, halfH, zLo - t / 2], // behind baseline
      [80, 1, 80, 0, -4, centerZ], // fell through the world
    ];
    for (const [hx, hy, hz, x, y, z] of sensors) {
      const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(x, y, z)
        .setSensor(true);
      const col = ctx.world.createCollider(desc, body);
      ctx.physics.tag(col, 'oob');
      ctx.physics.onCollisionStart(col, (other) => this.onOobEnter(other));
    }

    ctx.events.on('ball:respawned', () => {
      this.oobPending = false;
    });
  }

  fixedUpdate(_dt: number): void {}

  update(_dt: number, _alpha: number): void {}

  private onOobEnter(otherHandle: number): void {
    if (this.oobPending) return;
    if (this.ctx.physics.tagOf(otherHandle) !== 'ball') return;
    this.oobPending = true;
    const p = this.ctx.physics.colliderPosition(otherHandle);
    this.ctx.events.emit('ball:outOfBounds', {
      position: p ? { x: p.x, y: p.y, z: p.z } : { x: 0, y: 0, z: 0 },
    });
  }
}

/** Paints the court onto a canvas: apron, wood, key, and regulation-ish lines. */
function makeCourtTexture(): THREE.CanvasTexture {
  const c = CONFIG.court;
  const colors = {
    apron: '#5b6770',
    wood: '#c89058',
    woodDark: '#bd854e',
    key: '#b3502e',
    lines: '#f5f0e6',
  };

  const xMin = -(c.width / 2 + c.apron);
  const xMax = c.width / 2 + c.apron;
  const zMin = -c.apron;
  const zMax = c.length + c.apron;
  const W = 2048;
  const H = Math.round((W * (zMax - zMin)) / (xMax - xMin));
  const S = W / (xMax - xMin); // px per meter (uniform: H matches aspect)

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('2d canvas unavailable');

  const X = (x: number) => ((x - xMin) / (xMax - xMin)) * W;
  const Z = (z: number) => ((z - zMin) / (zMax - zMin)) * H;

  // Apron, then hardwood.
  g.fillStyle = colors.apron;
  g.fillRect(0, 0, W, H);
  g.fillStyle = colors.wood;
  g.fillRect(X(-c.width / 2), Z(0), c.width * S, c.length * S);

  // Subtle alternating plank stripes running baseline → half court.
  g.fillStyle = colors.woodDark;
  g.globalAlpha = 0.35;
  const plank = 0.9;
  for (let x = -c.width / 2; x < c.width / 2; x += plank * 2) {
    g.fillRect(X(x), Z(0), plank * S, c.length * S);
  }
  g.globalAlpha = 1;

  // Painted key.
  g.fillStyle = colors.key;
  g.fillRect(X(-c.keyWidth / 2), Z(0), c.keyWidth * S, c.keyLength * S);

  g.strokeStyle = colors.lines;
  g.lineWidth = c.lineWidth * S;

  // Court boundary and key.
  g.strokeRect(X(-c.width / 2), Z(0), c.width * S, c.length * S);
  g.strokeRect(X(-c.keyWidth / 2), Z(0), c.keyWidth * S, c.keyLength * S);

  // Free-throw circle.
  g.beginPath();
  g.arc(X(0), Z(c.keyLength), c.ftCircleRadius * S, 0, Math.PI * 2);
  g.stroke();

  // Half-court line and center semicircle (opening toward the hoop).
  g.beginPath();
  g.arc(X(0), Z(c.length), c.centerCircleRadius * S, Math.PI, Math.PI * 2);
  g.stroke();

  // Three-point arc centered on the rim, with corner lines.
  const rimZ = CONFIG.hoop.rimCenterZ;
  const xCorner = c.width / 2 - c.cornerThreeOffset;
  const R = c.threePointRadius;
  const a = Math.acos(Math.min(1, xCorner / R));
  g.beginPath();
  g.arc(X(0), Z(rimZ), R * S, a, Math.PI - a);
  g.stroke();
  const zJoin = rimZ + Math.sqrt(Math.max(0, R * R - xCorner * xCorner));
  for (const sx of [-1, 1]) {
    g.beginPath();
    g.moveTo(X(sx * xCorner), Z(0));
    g.lineTo(X(sx * xCorner), Z(zJoin));
    g.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
