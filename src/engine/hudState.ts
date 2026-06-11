import type { ActorId } from './types';

/**
 * Per-frame HUD data, written by gameplay systems and read by ui/HUD.
 * Continuous values flow through this struct; discrete moments (toasts,
 * score pops) flow through the event bus. ui/ never imports gameplay modules.
 */
export interface HudState {
  meter: {
    visible: boolean;
    /** 0..1, bottom to top. */
    value: number;
    /** [lo, hi] in meter space — release inside = PERFECT. */
    perfectWindow: [number, number];
    /** [lo, hi] — release inside (but outside perfect) = GOOD. */
    goodWindow: [number, number];
  };
  score: number;
  stats: { makes: number; attempts: number; streak: number };
  possession: ActorId | null;
  /** Non-null while a match mode is running. */
  match: { you: number; opp: number; target: number } | null;
}

export const HUD_STATE: HudState = {
  meter: {
    visible: false,
    value: 0,
    perfectWindow: [0.78, 0.86],
    goodWindow: [0.68, 0.96],
  },
  score: 0,
  stats: { makes: 0, attempts: 0, streak: 0 },
  possession: null,
  match: null,
};

/** Fresh-session reset (mode start). */
export function resetHudState(): void {
  HUD_STATE.meter.visible = false;
  HUD_STATE.meter.value = 0;
  HUD_STATE.score = 0;
  HUD_STATE.stats.makes = 0;
  HUD_STATE.stats.attempts = 0;
  HUD_STATE.stats.streak = 0;
  HUD_STATE.possession = null;
  HUD_STATE.match = null;
}
