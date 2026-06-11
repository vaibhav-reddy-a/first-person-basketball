import type * as THREE from 'three';
import type * as RAPIER from '@dimforge/rapier3d-compat';
import type { EventBus } from './events';
import type { InputState } from './input';
import type { PhysicsWorld } from './physics';

/**
 * 'player' is reserved for the human. Bots use stable string ids ('bot' is
 * the original teammate; defenders/teammates added in phase 2 get their own).
 * The `(string & {})` arm keeps literal autocomplete while allowing new ids
 * without touching this contract.
 */
export type ActorId = 'player' | 'bot' | (string & {});
export type Surface = 'floor' | 'rim' | 'backboard' | 'body';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/**
 * The frozen event contract between modules. ui/ and audio/ are built against
 * this map and never import gameplay modules.
 */
export type GameEvents = {
  'ball:bounce': { impactSpeed: number; surface: Surface };
  'ball:grabbed': { holder: ActorId };
  'ball:released': {
    kind: 'shot' | 'pass';
    by: ActorId;
    flightTime: number;
    /** Where the ball left the hands. */
    releasePosition: Vec3Like;
    /** Shooter's feet at release — scoring judges 2 vs 3 from here. */
    shooterPosition?: Vec3Like;
  };
  'ball:stolen': { from: ActorId; by: ActorId };
  'ball:outOfBounds': { position: Vec3Like };
  'ball:respawned': { position: Vec3Like };
  'shot:graded': { grade: 'PERFECT' | 'GOOD' | 'EARLY' | 'LATE'; by: ActorId };
  'shot:scored': { points: 2 | 3; swish: boolean; by: ActorId };
  'shot:missed': { by: ActorId };
  'pass:incoming': { target: ActorId; eta: number };
  'bot:callForBall': Record<string, never>;
  'player:footstep': { speed: number };
  'player:landed': { impactSpeed: number };
  'debug:spawnBall': Record<string, never>;
};

export interface EngineContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  world: RAPIER.World;
  events: EventBus<GameEvents>;
  input: InputState;
  physics: PhysicsWorld;
}

export interface GameSystem {
  init(ctx: EngineContext): void | Promise<void>;
  /** Gameplay + physics intent. dt is always CONFIG.physics.fixedDt. */
  fixedUpdate(dt: number): void;
  /** Per-frame visuals only. alpha is the render interpolation factor. */
  update(dt: number, alpha: number): void;
}
