import type { Engine } from '../engine/Engine';
import type { EngineContext, GameSystem } from '../engine/types';
import { Menu } from '../ui/Menu';
import type { GameMode, ModeServices, ModeWorld } from './types';

type Flow = 'MENU' | 'PLAYING' | 'PAUSED' | 'WAIT_LOCK';

/**
 * Owns the menu flow and the active mode. Boots into the main menu with the
 * engine paused; Esc in game pauses back to it. After Resume/Start the world
 * stays frozen until the pointer is actually re-locked, so nothing moves
 * while the player's hand is off the mouse.
 */
export class ModeManager implements GameSystem {
  private ctx!: EngineContext;
  private menu!: Menu;
  private flow: Flow = 'MENU';
  private current: GameMode | null = null;
  private services!: ModeServices;

  constructor(
    private readonly engine: Engine,
    private readonly world: ModeWorld,
    private readonly modes: GameMode[],
  ) {}

  init(ctx: EngineContext): void {
    this.ctx = ctx;
    this.menu = new Menu(
      this.modes.map((m) => ({
        id: m.id,
        label: m.label.toUpperCase(),
        enabled: true,
      })),
      {
        onSelect: (id) => this.startMode(id),
        onResume: () => this.resume(),
      },
    );
    this.menu.mount();
    this.services = {
      events: ctx.events,
      endMode: (message) => this.endMode(message),
    };
    this.engine.paused = true;
    this.menu.show('main');
  }

  fixedUpdate(dt: number): void {
    // Only runs while unpaused, i.e. flow === 'PLAYING'.
    this.current?.fixedUpdate(dt);
  }

  update(_dt: number, _alpha: number): void {
    const locked = this.ctx.input.pointerLocked;
    if (this.flow === 'PLAYING' && !locked) {
      // Esc (or focus loss) — freeze and offer the menu.
      this.flow = 'PAUSED';
      this.engine.paused = true;
      this.menu.show('pause');
    } else if (this.flow === 'WAIT_LOCK' && locked) {
      this.flow = 'PLAYING';
      this.engine.paused = false;
    }
  }

  private startMode(id: string): void {
    const mode = this.modes.find((m) => m.id === id);
    if (!mode) return;
    // Always teardown (even restarting the same mode) so event subscriptions
    // taken in setup never stack.
    this.current?.teardown(this.world);
    this.current = mode;
    mode.setup(this.world, this.services);
    this.awaitLock();
  }

  /** Match over: freeze, release the pointer, show the result as the title. */
  private endMode(message: string): void {
    this.flow = 'MENU';
    this.engine.paused = true;
    document.exitPointerLock();
    this.menu.show('main', message);
  }

  private resume(): void {
    if (!this.current) return;
    this.awaitLock();
  }

  /** Hide the menu; gameplay unfreezes once the pointer is locked again. */
  private awaitLock(): void {
    this.menu.hide();
    this.flow = 'WAIT_LOCK';
  }
}
