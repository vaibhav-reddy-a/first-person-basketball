import * as RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { CONFIG } from '../config';
import type { ActorId, EngineContext, GameSystem, Vec3Like } from '../engine/types';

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
  private ctx!: EngineContext;
  private tick = 0;

  // Live shot being judged: armed on ball:released(kind=shot), resolved by
  // sensor crossing (score) or floor/OOB (miss).
  private pendingBy: ActorId | null = null;
  private shooterPos: Vec3Like | null = null;
  private rimOrBoardTouched = false;
  private armedAtTick = -1;

  init(ctx: EngineContext): void {
    this.ctx = ctx;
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

    // Any rim/board contact since release kills the swish flag. These direct
    // callbacks are ungated, unlike ball:bounce (min-speed + cooldown), so
    // soft grazes count.
    const touched = (other: number): void => {
      if (ctx.physics.tagOf(other) === 'ball') this.rimOrBoardTouched = true;
    };

    const boardDesc = RAPIER.ColliderDesc.cuboid(
      h.boardWidth / 2,
      h.boardHeight / 2,
      h.boardThickness / 2,
    )
      .setTranslation(0, boardCenterY, faceZ - h.boardThickness / 2)
      .setRestitution(h.boardRestitution)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min)
      .setFriction(h.boardFriction);
    const boardCol = ctx.world.createCollider(boardDesc, body);
    ctx.physics.tag(boardCol, 'backboard');
    ctx.physics.onCollisionStart(boardCol, touched);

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
      const rimCol = ctx.world.createCollider(desc, body);
      ctx.physics.tag(rimCol, 'rim');
      ctx.physics.onCollisionStart(rimCol, touched);
    }

    // Score sensors: crossing top (descending) then bottom = made basket.
    const topDesc = RAPIER.ColliderDesc.cylinder(0.02, h.scoreSensorRadius)
      .setTranslation(rimCenter.x, rimCenter.y + h.scoreSensorTopOffset, rimCenter.z)
      .setSensor(true);
    const topCol = ctx.world.createCollider(topDesc, body);
    ctx.physics.tag(topCol, 'scoreTop');
    ctx.physics.onCollisionStart(topCol, (other) => this.onTopSensor(other));
    const bottomDesc = RAPIER.ColliderDesc.cylinder(0.02, h.scoreSensorRadius)
      .setTranslation(rimCenter.x, rimCenter.y - h.scoreSensorBottomOffset, rimCenter.z)
      .setSensor(true);
    const bottomCol = ctx.world.createCollider(bottomDesc, body);
    ctx.physics.tag(bottomCol, 'scoreBottom');
    ctx.physics.onCollisionStart(bottomCol, (other) => this.onBottomSensor(other));

    ctx.events.on('ball:released', (p) => {
      if (p.kind === 'shot') {
        this.pendingBy = p.by;
        this.shooterPos = p.shooterPosition ?? p.releasePosition;
        this.rimOrBoardTouched = false;
        this.armedAtTick = -1;
      } else {
        this.pendingBy = null; // passes don't score in phase 1
      }
    });
    ctx.events.on('ball:bounce', (p) => {
      if (p.surface === 'floor') this.resolveMiss();
    });
    ctx.events.on('ball:outOfBounds', () => this.resolveMiss());
    // Safety net: the floor-bounce event is gated (min speed + cooldown), so a
    // pickup must also settle any still-pending shot as a miss.
    ctx.events.on('ball:grabbed', () => this.resolveMiss());
  }

  fixedUpdate(_dt: number): void {
    this.tick += 1;
  }

  update(_dt: number, _alpha: number): void {}

  private onTopSensor(other: number): void {
    if (this.pendingBy === null) return;
    if (this.ctx.physics.tagOf(other) !== 'ball') return;
    const body = this.ctx.world.getCollider(other)?.parent();
    if (!body) return;
    // Only a descending crossing arms the score; a ball bouncing up through
    // from below must not.
    if (body.linvel().y < -CONFIG.scoring.topSensorMinDownSpeed) {
      this.armedAtTick = this.tick;
    }
  }

  private onBottomSensor(other: number): void {
    if (this.pendingBy === null || this.armedAtTick < 0) return;
    if (this.ctx.physics.tagOf(other) !== 'ball') return;
    const windowTicks = CONFIG.scoring.scoreWindowSec / CONFIG.physics.fixedDt;
    if (this.tick - this.armedAtTick > windowTicks) return;
    // A rim deflection can drop a ball into the bottom sensor's annulus from
    // outside the rim; require it to still be descending.
    const body = this.ctx.world.getCollider(other)?.parent();
    if (!body || body.linvel().y >= 0) return;

    this.ctx.events.emit('shot:scored', {
      points: this.isThree(this.shooterPos) ? 3 : 2,
      swish: !this.rimOrBoardTouched,
      by: this.pendingBy,
    });
    this.pendingBy = null;
    this.armedAtTick = -1;
  }

  /** Radial arc plus the straight corner-three segments near the baseline. */
  private isThree(s: Vec3Like | null): boolean {
    if (!s) return false;
    const c = CONFIG.court;
    const rimZ = CONFIG.hoop.rimCenterZ;
    const cornerX = c.width / 2 - c.cornerThreeOffset;
    const R = c.threePointRadius;
    const zJoin = rimZ + Math.sqrt(Math.max(0, R * R - cornerX * cornerX));
    if (s.z <= zJoin) return Math.abs(s.x) > cornerX;
    return Math.hypot(s.x, s.z - rimZ) > R;
  }

  private resolveMiss(): void {
    if (this.pendingBy === null) return;
    this.ctx.events.emit('shot:missed', { by: this.pendingBy });
    this.pendingBy = null;
    this.armedAtTick = -1;
  }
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
