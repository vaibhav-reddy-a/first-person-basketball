import { CONFIG } from '../config';
import { HUD_STATE, resetHudState } from '../engine/hudState';
import type { ActorId } from '../engine/types';
import type { Defender } from '../bot/Defender';
import type { GameMode, ModeServices, ModeWorld } from './types';

/**
 * 2v2: you + your teammate vs both defenders, first to the match target.
 * Same skeleton as the 1v1 — check-ball after makes, live role flips on
 * rebounds/steals — with team-level possession: one defender marks you, the
 * other marks the teammate; on away offense the rebound-winner carries and
 * the other spaces; your teammate drops into help defense.
 */
export class Match2v2 implements GameMode {
  readonly id = 'match-2v2';
  readonly label: string;

  private you = 0;
  private opp = 0;
  private offenseHome = true;
  private carrier: Defender | null = null;
  private live = false;
  private world!: ModeWorld;
  private services!: ModeServices;
  private unsubs: Array<() => void> = [];

  constructor() {
    this.label = `2v2 Match · First to ${CONFIG.match.targetScore}`;
  }

  setup(world: ModeWorld, services: ModeServices): void {
    this.world = world;
    this.services = services;
    resetHudState();
    this.you = 0;
    this.opp = 0;
    this.offenseHome = true;
    this.carrier = null;

    world.player.reset();
    world.teammate.setActive(true);
    world.teammate.reset();
    world.teammate.setOpponents([world.defender.id, world.defender2.id]);
    for (const d of [world.defender, world.defender2]) {
      d.setActive(true);
      d.reset();
      d.setCompetitive(true);
    }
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
    world.teammate.setOpponents([]);
    for (const d of [world.defender, world.defender2]) {
      d.setRole('defense');
      d.setCompetitive(false);
    }
  }

  private isHome(id: ActorId): boolean {
    return id === 'player' || id === this.world.teammate.id;
  }

  private isAway(id: ActorId): boolean {
    return id === this.world.defender.id || id === this.world.defender2.id;
  }

  private check(): void {
    this.live = false;
    this.world.ball.resetTo(CONFIG.match.checkSpot);
    this.applyRoles();
  }

  private applyRoles(): void {
    const { defender, defender2 } = this.world;
    if (this.offenseHome) {
      defender.setRole('defense');
      defender2.setRole('defense');
    } else {
      const carrier = this.carrier ?? defender;
      const other = carrier === defender ? defender2 : defender;
      carrier.setRole('offense');
      other.setRole('support');
    }
  }

  private onScored(points: number, by: ActorId): void {
    if (this.isHome(by)) this.you += points;
    else if (this.isAway(by)) this.opp += points;
    this.syncHud();

    const target = CONFIG.match.targetScore;
    if (this.you >= target) {
      this.services.endMode(`YOUR TEAM WINS ${this.you} – ${this.opp}`);
      return;
    }
    if (this.opp >= target) {
      this.services.endMode(`OPPONENTS WIN ${this.opp} – ${this.you}`);
      return;
    }

    const scorerHome = this.isHome(by);
    this.offenseHome = CONFIG.match.makeItTake ? scorerHome : !scorerHome;
    if (!this.offenseHome && this.isAway(by)) {
      this.carrier = by === this.world.defender.id ? this.world.defender : this.world.defender2;
    }
    this.check();
  }

  private onGrabbed(holder: ActorId): void {
    const holderHome = this.isHome(holder);
    const holderAway = this.isAway(holder);
    if (!holderHome && !holderAway) return;

    if (holderAway) {
      this.carrier =
        holder === this.world.defender.id ? this.world.defender : this.world.defender2;
    }
    if (!this.live && holderHome === this.offenseHome) {
      this.live = true;
      this.applyRoles();
      return;
    }
    if (holderHome !== this.offenseHome) {
      // Live change of possession — flip teams in place.
      this.offenseHome = holderHome;
      this.live = true;
    }
    this.applyRoles();
  }

  private syncHud(): void {
    HUD_STATE.match = { you: this.you, opp: this.opp, target: CONFIG.match.targetScore };
  }
}
