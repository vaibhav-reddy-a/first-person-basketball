import { CONFIG } from '../config';
import { HUD_STATE, resetHudState } from '../engine/hudState';
import type { ActorId } from '../engine/types';
import type { GameMode, ModeServices, ModeWorld } from './types';

/**
 * Half-court 1v1 vs the defender, first to CONFIG.match.targetScore.
 * Check-ball at the top after every made basket (make-it-take-it by config);
 * rebounds and steals flip roles live — streetball "play it where it is".
 * The teammate bot sits this one out.
 */
export class Match1v1 implements GameMode {
  readonly id = 'match-1v1';
  readonly label: string;

  private you = 0;
  private opp = 0;
  private offense: ActorId = 'player';
  private live = false;
  private world!: ModeWorld;
  private services!: ModeServices;
  private unsubs: Array<() => void> = [];

  constructor() {
    this.label = `1v1 Match · First to ${CONFIG.match.targetScore}`;
  }

  setup(world: ModeWorld, services: ModeServices): void {
    this.world = world;
    this.services = services;
    resetHudState();
    this.you = 0;
    this.opp = 0;
    this.offense = 'player';

    world.player.reset();
    world.teammate.setActive(false);
    world.teammate.setOpponents([]);
    world.defender.setActive(true);
    world.defender.reset();
    world.defender.setCompetitive(true);
    world.defender2.setActive(false);
    this.syncHud();

    this.unsubs.push(
      services.events.on('shot:scored', (p) => this.onScored(p.points, p.by)),
      services.events.on('ball:grabbed', (p) => this.onGrabbed(p.holder)),
    );
    this.check();
  }

  fixedUpdate(_dt: number): void {}

  teardown(world: ModeWorld): void {
    for (const u of this.unsubs) u();
    this.unsubs = [];
    HUD_STATE.match = null;
    world.defender.setRole('defense');
    world.defender.setCompetitive(false);
  }

  private get defId(): ActorId {
    return this.world.defender.id;
  }

  /** Dead-ball reset: ball to the top, roles set; live again on the pickup. */
  private check(): void {
    this.live = false;
    this.world.ball.resetTo(CONFIG.match.checkSpot);
    this.world.defender.setRole(this.offense === this.defId ? 'offense' : 'defense');
  }

  private onScored(points: number, by: ActorId): void {
    if (by === 'player') this.you += points;
    else if (by === this.defId) this.opp += points;
    this.syncHud();

    const target = CONFIG.match.targetScore;
    if (this.you >= target) {
      this.services.endMode(`YOU WIN ${this.you} – ${this.opp}`);
      return;
    }
    if (this.opp >= target) {
      this.services.endMode(`OPPONENT WINS ${this.opp} – ${this.you}`);
      return;
    }

    this.offense = CONFIG.match.makeItTake
      ? by
      : by === 'player'
        ? this.defId
        : 'player';
    this.check();
  }

  private onGrabbed(holder: ActorId): void {
    if (!this.live && holder === this.offense) {
      this.live = true;
      return;
    }
    // Live change of possession (defensive rebound, loose-ball steal, or
    // even snatching the check ball): roles flip in place, play continues.
    if (holder !== this.offense && (holder === 'player' || holder === this.defId)) {
      this.offense = holder;
      this.live = true;
      this.world.defender.setRole(this.offense === this.defId ? 'offense' : 'defense');
    }
  }

  private syncHud(): void {
    HUD_STATE.match = { you: this.you, opp: this.opp, target: CONFIG.match.targetScore };
  }
}
