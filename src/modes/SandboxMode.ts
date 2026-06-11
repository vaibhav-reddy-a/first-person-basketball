import { CONFIG } from '../config';
import { resetHudState } from '../engine/hudState';
import type { GameMode, ModeServices, ModeWorld } from './types';

/**
 * The phase-1 shootaround: player, teammate bot, one ball, no rules — with an
 * optional defender for closed-out shooting practice (M9).
 */
export class SandboxMode implements GameMode {
  readonly id: string;
  readonly label: string;

  constructor(private readonly withDefender: boolean) {
    this.id = withDefender ? 'sandbox-defense' : 'sandbox';
    this.label = withDefender ? 'Practice vs Defender' : 'Sandbox Shootaround';
  }

  setup(world: ModeWorld, _services: ModeServices): void {
    resetHudState();
    world.player.reset();
    world.ball.resetTo(CONFIG.ball.spawn);
    world.teammate.reset();
    world.teammate.setActive(true);
    world.defender.setActive(this.withDefender);
    if (this.withDefender) world.defender.reset();
    world.defender2.setActive(false);
    world.teammate.setOpponents([]);
  }

  fixedUpdate(_dt: number): void {}

  teardown(_world: ModeWorld): void {}
}
