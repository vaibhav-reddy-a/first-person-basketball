import type { Ball } from '../ball/Ball';
import type { Bot } from '../bot/Bot';
import type { Defender } from '../bot/Defender';
import type { EventBus } from '../engine/events';
import type { GameEvents } from '../engine/types';
import type { PlayerController } from '../player/PlayerController';

/** Everything a mode may arrange. Grows in M10 (match rules). */
export interface ModeWorld {
  player: PlayerController;
  ball: Ball;
  teammate: Bot;
  defender: Defender;
}

/** What ModeManager provides to a running mode. */
export interface ModeServices {
  events: EventBus<GameEvents>;
  /** Freeze the world and show the menu with a result message. */
  endMode(message: string): void;
}

/**
 * A game mode owns the roster and the rules. Sandbox is rule-free; match
 * modes add possession/scoring logic via events and fixedUpdate.
 */
export interface GameMode {
  readonly id: string;
  readonly label: string;
  /** Arrange actors and reset state. Called on every (re)start. */
  setup(world: ModeWorld, services: ModeServices): void;
  /** Rules tick; runs only while this mode is active and unpaused. */
  fixedUpdate(dt: number): void;
  /** Must release event subscriptions taken in setup. */
  teardown(world: ModeWorld): void;
}
