import * as THREE from 'three';
import { CONFIG } from '../config';
import { EventBus } from './events';
import { InputState } from './input';
import { FixedLoop } from './loop';
import { initRapier, PhysicsWorld } from './physics';
import type { EngineContext, GameEvents, GameSystem } from './types';

export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly events = new EventBus<GameEvents>();
  readonly input = new InputState();
  readonly physics: PhysicsWorld;
  private readonly systems: GameSystem[] = [];
  private readonly loop: FixedLoop;

  private constructor(canvas: HTMLCanvasElement) {
    this.physics = new PhysicsWorld();

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;

    const sky = new THREE.Color(0x8fb8d8);
    this.scene.background = sky;
    this.scene.fog = new THREE.Fog(sky, 45, 110);

    this.camera = new THREE.PerspectiveCamera(
      70,
      window.innerWidth / window.innerHeight,
      0.05,
      200,
    );
    // M1 spectator camera: behind the free-throw line, framing the hoop.
    // The player controller takes over the camera in M2.
    this.camera.position.set(0, 1.9, 11);
    this.camera.lookAt(0, 2.6, CONFIG.hoop.rimCenterZ);
    // In the scene graph so camera-attached children (first-person arms) render.
    this.scene.add(this.camera);

    const hemi = new THREE.HemisphereLight(0xcfe5ff, 0x6e5b46, 0.7);
    const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
    sun.position.set(8, 14, 10);
    sun.target.position.set(0, 0, 5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -14;
    sun.shadow.camera.right = 14;
    sun.shadow.camera.top = 14;
    sun.shadow.camera.bottom = -14;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 45;
    sun.shadow.bias = -0.0004;
    this.scene.add(hemi, sun, sun.target);

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });

    this.input.attach(window);
    this.input.attachPointer(canvas);
    this.loop = new FixedLoop(
      (dt) => this.fixedStep(dt),
      (dt, alpha) => this.renderFrame(dt, alpha),
    );
  }

  static async create(canvas: HTMLCanvasElement): Promise<Engine> {
    await initRapier();
    return new Engine(canvas);
  }

  register(system: GameSystem): void {
    this.systems.push(system);
  }

  async start(): Promise<void> {
    const ctx: EngineContext = {
      scene: this.scene,
      camera: this.camera,
      world: this.physics.world,
      events: this.events,
      input: this.input,
      physics: this.physics,
    };
    for (const s of this.systems) await s.init(ctx);
    this.loop.start();
  }

  /** While true, gameplay and physics freeze; rendering and DOM continue. */
  paused = false;

  private fixedStep(dt: number): void {
    if (!this.paused) {
      for (const s of this.systems) s.fixedUpdate(dt);
      this.physics.step();
    }
    this.input.postFixedStep();
  }

  private renderFrame(dt: number, alpha: number): void {
    for (const s of this.systems) s.update(dt, alpha);
    this.physics.applyRender(alpha);
    this.renderer.render(this.scene, this.camera);
  }
}
