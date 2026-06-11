import type { Ball } from '../ball/Ball';
import type { Bot } from '../bot/Bot';
import type { Defender } from '../bot/Defender';
import type { PlayerController } from '../player/PlayerController';

/** Everything a mode may arrange. Grows in M10 (match rules). */
export interface ModeWorld {
  player: PlayerController;
  ball: Ball;
  teammate: Bot;
  defender: Defender;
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
