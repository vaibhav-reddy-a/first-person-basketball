import { CONFIG } from '../config';
import { resetHudState } from '../engine/hudState';
import type { GameMode, ModeWorld } from './types';

/** The phase-1 shootaround: player, teammate bot, one ball, no rules. */
export class SandboxMode implements GameMode {
  readonly id = 'sandbox';
  readonly label = 'Sandbox Shootaround';

  setup(world: ModeWorld): void {
    resetHudState();
    world.player.reset();
    world.ball.resetTo(CONFIG.ball.spawn);
    world.teammate.reset();
    world.teammate.setActive(true);
  }

  fixedUpdate(_dt: number): void {}

  teardown(_world: ModeWorld): void {}
}
