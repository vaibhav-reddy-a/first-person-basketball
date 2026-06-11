import type { Ball } from '../ball/Ball';
import type { Bot } from '../bot/Bot';
import type { PlayerController } from '../player/PlayerController';

/** Everything a mode may arrange. Grows in M9/M10 (defenders, rules). */
export interface ModeWorld {
  player: PlayerController;
  ball: Ball;
  teammate: Bot;
}

/**
 * A game mode owns the roster and the rules. Sandbox is rule-free; match
 * modes (M10+) add possession/scoring logic in fixedUpdate.
 */
export interface GameMode {
  readonly id: string;
  readonly label: string;
  /** Arrange actors and reset state. Called on every (re)start. */
  setup(world: ModeWorld): void;
  /** Rules tick; runs only while this mode is active and unpaused. */
  fixedUpdate(dt: number): void;
  teardown(world: ModeWorld): void;
}
