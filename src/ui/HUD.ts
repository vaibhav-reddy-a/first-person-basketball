import { CONFIG } from '../config';
import { HUD_STATE } from '../engine/hudState';
import type { EngineContext, GameSystem } from '../engine/types';

/**
 * DOM/CSS overlay HUD. Reads exactly two inputs: HUD_STATE (continuous values,
 * polled in update) and ctx.events (discrete moments). Never imports gameplay
 * modules. pointer-events: none on the root so clicks reach the canvas.
 */
export class HUD implements GameSystem {
  private ctx!: EngineContext;

  private scoreValueEl!: HTMLElement;
  private statsEl!: HTMLElement;
  private streakEl!: HTMLElement;
  private meterEl!: HTMLElement;
  private meterFillEl!: HTMLElement;
  private meterGoodEl!: HTMLElement;
  private meterPerfectEl!: HTMLElement;
  private toastEl!: HTMLElement;
  private controlsEl!: HTMLElement;
  private hintEl!: HTMLElement;

  // Change-detection caches so the DOM is only touched when values move.
  private lastScore = NaN;
  private lastMakes = NaN;
  private lastAttempts = NaN;
  private lastStreak = NaN;
  private lastMeterVisible = false;
  private lastMeterValue = NaN;
  private lastPerfectLo = NaN;
  private lastPerfectHi = NaN;
  private lastGoodLo = NaN;
  private lastGoodHi = NaN;

  private toastAge = 0;
  private toastLive = false;
  private controlsVisible = false;
  private crosshairEl!: HTMLElement;
  private ballChipEl!: HTMLElement;
  private lastPossession: string | null = 'unset';
  private matchEl!: HTMLElement;
  private lastMatchYou = -1;
  private lastMatchOpp = -1;
  private lastMatchVisible = false;

  init(ctx: EngineContext): void {
    this.ctx = ctx;

    const style = document.createElement('style');
    style.textContent = HUD_CSS;
    document.head.appendChild(style);

    const root = el('div', 'hud-root');
    this.crosshairEl = el('div', 'hud-crosshair');
    root.appendChild(this.crosshairEl);
    this.ballChipEl = el('div', 'hud-ball-chip');
    const dot = el('span', 'hud-ball-dot');
    const label = el('span', 'hud-ball-label');
    label.textContent = 'BALL';
    this.ballChipEl.append(dot, label);
    root.appendChild(this.ballChipEl);
    this.matchEl = el('div', 'hud-match');
    root.appendChild(this.matchEl);
    root.appendChild(this.buildScorePanel());
    root.appendChild(this.buildMeter());
    this.toastEl = el('div', 'hud-toast');
    root.appendChild(this.toastEl);
    this.controlsEl = this.buildControls();
    root.appendChild(this.controlsEl);
    this.hintEl = el('div', 'hud-hint');
    this.hintEl.textContent = 'Click to play · H for controls';
    root.appendChild(this.hintEl);
    document.body.appendChild(root);

    const syncHint = (): void => {
      this.hintEl.classList.toggle('hidden', document.pointerLockElement !== null);
    };
    document.addEventListener('pointerlockchange', syncHint);
    syncHint();

    ctx.events.on('shot:graded', ({ grade }) => {
      this.showToast(grade, GRADE_CLASS[grade]);
    });
    ctx.events.on('shot:scored', ({ points, swish, by }) => {
      if (by === 'player') {
        this.showToast(`+${points}`, 'hud-toast--score');
        if (swish) {
          const s = el('span', 'hud-toast-swish');
          s.textContent = ' SWISH!';
          this.toastEl.appendChild(s);
        }
      } else if (by === 'bot') {
        this.showToast(`TEAMMATE +${points}`, 'hud-toast--score');
      } else {
        this.showToast(`OPPONENT +${points}`, 'hud-toast--bot');
      }
    });
    ctx.events.on('ball:outOfBounds', () => {
      this.showToast('OUT OF BOUNDS', 'hud-toast--oob');
    });
    ctx.events.on('ball:stolen', ({ from, by }) => {
      if (by === 'player') this.showToast('STOLEN!', 'hud-toast--perfect');
      else if (from === 'player') this.showToast('STRIPPED!', 'hud-toast--late');
      else this.showToast('STEAL', 'hud-toast--bot');
    });
  }

  fixedUpdate(_dt: number): void {
    if (this.ctx.input.consumePress('KeyH')) {
      this.controlsVisible = !this.controlsVisible;
      this.controlsEl.classList.toggle('visible', this.controlsVisible);
    }
  }

  update(dt: number, _alpha: number): void {
    this.syncScore();
    this.syncMeter();
    this.syncPossession();
    this.syncMatch();

    // Toast lifetime is config-driven; read at point of use (debug panel may
    // change it live). CSS handles the actual fade.
    if (this.toastLive) {
      this.toastAge += dt;
      if (this.toastAge >= CONFIG.ui.toastDurationSec) {
        this.toastLive = false;
        this.toastEl.classList.remove('show');
      }
    }
  }

  private syncScore(): void {
    const { score, stats } = HUD_STATE;
    if (score !== this.lastScore) {
      this.lastScore = score;
      this.scoreValueEl.textContent = String(score);
    }
    if (stats.makes !== this.lastMakes || stats.attempts !== this.lastAttempts) {
      this.lastMakes = stats.makes;
      this.lastAttempts = stats.attempts;
      this.statsEl.textContent = `${stats.makes} / ${stats.attempts}`;
    }
    if (stats.streak !== this.lastStreak) {
      this.lastStreak = stats.streak;
      this.streakEl.textContent = `STREAK ${stats.streak}`;
      this.streakEl.classList.toggle('hot', stats.streak >= 2);
    }
  }

  private syncMatch(): void {
    const m = HUD_STATE.match;
    const visible = m !== null;
    if (visible !== this.lastMatchVisible) {
      this.lastMatchVisible = visible;
      this.matchEl.classList.toggle('show', visible);
    }
    if (!m) return;
    if (m.you !== this.lastMatchYou || m.opp !== this.lastMatchOpp) {
      this.lastMatchYou = m.you;
      this.lastMatchOpp = m.opp;
      this.matchEl.textContent = `YOU ${m.you}  ·  ${m.opp} OPP   —   to ${m.target}`;
    }
  }

  private syncPossession(): void {
    const p = HUD_STATE.possession;
    if (p === this.lastPossession) return;
    this.lastPossession = p;
    const mine = p === 'player';
    this.ballChipEl.classList.toggle('show', mine);
    this.crosshairEl.classList.toggle('has-ball', mine);
  }

  private syncMeter(): void {
    const m = HUD_STATE.meter;
    if (m.visible !== this.lastMeterVisible) {
      this.lastMeterVisible = m.visible;
      this.meterEl.classList.toggle('visible', m.visible);
    }
    if (!m.visible) return;

    if (m.value !== this.lastMeterValue) {
      this.lastMeterValue = m.value;
      this.meterFillEl.style.height = `${clamp01(m.value) * 100}%`;
    }
    const [pLo, pHi] = m.perfectWindow;
    if (pLo !== this.lastPerfectLo || pHi !== this.lastPerfectHi) {
      this.lastPerfectLo = pLo;
      this.lastPerfectHi = pHi;
      placeBand(this.meterPerfectEl, pLo, pHi);
    }
    const [gLo, gHi] = m.goodWindow;
    if (gLo !== this.lastGoodLo || gHi !== this.lastGoodHi) {
      this.lastGoodLo = gLo;
      this.lastGoodHi = gHi;
      placeBand(this.meterGoodEl, gLo, gHi);
    }
  }

  /** Newest toast replaces the previous one; reflow restarts the transition. */
  private showToast(text: string, colorClass: string): void {
    this.toastEl.className = `hud-toast ${colorClass}`;
    this.toastEl.textContent = text;
    void this.toastEl.offsetWidth;
    this.toastEl.classList.add('show');
    this.toastAge = 0;
    this.toastLive = true;
  }

  private buildScorePanel(): HTMLElement {
    const panel = el('div', 'hud-score');
    this.scoreValueEl = el('div', 'hud-score-value');
    this.scoreValueEl.textContent = '0';
    this.statsEl = el('div', 'hud-score-sub');
    this.statsEl.textContent = '0 / 0';
    this.streakEl = el('div', 'hud-score-sub hud-streak');
    this.streakEl.textContent = 'STREAK 0';
    panel.append(this.scoreValueEl, this.statsEl, this.streakEl);
    return panel;
  }

  private buildMeter(): HTMLElement {
    this.meterEl = el('div', 'hud-meter');
    this.meterFillEl = el('div', 'hud-meter-fill');
    this.meterGoodEl = el('div', 'hud-meter-band hud-meter-good');
    this.meterPerfectEl = el('div', 'hud-meter-band hud-meter-perfect');
    // Layer order: fill below the translucent bands so the fill tints as it
    // sweeps through them.
    this.meterEl.append(this.meterFillEl, this.meterGoodEl, this.meterPerfectEl);
    return this.meterEl;
  }

  private buildControls(): HTMLElement {
    const panel = el('div', 'hud-controls');
    const title = el('div', 'hud-controls-title');
    title.textContent = 'CONTROLS';
    panel.appendChild(title);
    const grid = el('div', 'hud-controls-grid');
    for (const [key, action, pending] of CONTROL_ROWS) {
      const k = el('div', `hud-key${pending ? ' pending' : ''}`);
      k.textContent = key;
      const a = el('div', `hud-action${pending ? ' pending' : ''}`);
      a.textContent = action;
      grid.append(k, a);
    }
    panel.appendChild(grid);
    return panel;
  }
}

const GRADE_CLASS: Record<'PERFECT' | 'GOOD' | 'EARLY' | 'LATE', string> = {
  PERFECT: 'hud-toast--perfect',
  GOOD: 'hud-toast--good',
  EARLY: 'hud-toast--early',
  LATE: 'hud-toast--late',
};

// [key, action, notYetImplemented]
const CONTROL_ROWS: Array<[string, string, boolean]> = [
  ['Mouse', 'Look', false],
  ['WASD', 'Move', false],
  ['Shift', 'Sprint', false],
  ['Space', 'Jump', false],
  ['LMB hold/release', 'Shoot', false],
  ['T', 'Trajectory preview', false],
  ['E', 'Pass to bot', false],
  ['B', 'Spawn practice ball', false],
  ['R', 'Reset ball', false],
  ['G', 'Debug free-throw', false],
  ['H', 'This help', false],
  ['P', 'Debug panel', false],
];

function el(tag: 'div' | 'span', className: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  return e;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function placeBand(band: HTMLElement, lo: number, hi: number): void {
  band.style.bottom = `${clamp01(lo) * 100}%`;
  band.style.height = `${(clamp01(hi) - clamp01(lo)) * 100}%`;
}

const HUD_CSS = `
.hud-root {
  position: fixed; inset: 0; z-index: 10;
  pointer-events: none; user-select: none;
  font-family: system-ui, -apple-system, sans-serif;
  color: #e8eaed;
}

.hud-crosshair {
  position: absolute; left: 50%; top: 50%;
  width: 5px; height: 5px; margin: -2.5px 0 0 -2.5px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.6);
  box-shadow: 0 0 3px rgba(0, 0, 0, 0.6);
}
.hud-crosshair.has-ball {
  background: #ffb14d;
  box-shadow: 0 0 7px rgba(255, 150, 40, 0.85);
}

.hud-ball-chip {
  position: absolute; left: 50%; bottom: 11%;
  transform: translateX(-50%);
  display: flex; align-items: center; gap: 7px;
  padding: 5px 13px;
  background: rgba(18, 22, 28, 0.55);
  border-radius: 14px;
  font-size: 12px; font-weight: 600; letter-spacing: 0.14em;
  color: #ffb14d;
  opacity: 0;
  transition: opacity 0.15s ease;
}
.hud-ball-chip.show { opacity: 1; }
.hud-ball-dot {
  width: 9px; height: 9px; border-radius: 50%;
  background: #e8762e;
}

.hud-match {
  position: absolute; left: 50%; top: 16px;
  transform: translateX(-50%);
  padding: 8px 18px;
  background: rgba(18, 22, 28, 0.55);
  border-radius: 10px;
  font-size: 16px; font-weight: 700; letter-spacing: 0.08em;
  display: none;
}
.hud-match.show { display: block; }

.hud-score {
  position: absolute; top: 16px; right: 16px;
  min-width: 112px; padding: 10px 16px;
  background: rgba(18, 22, 28, 0.55);
  border-radius: 10px;
  text-align: right;
}
.hud-score-value { font-size: 30px; font-weight: 700; line-height: 1.1; }
.hud-score-sub {
  margin-top: 2px;
  font-size: 12px; letter-spacing: 0.05em;
  color: #a8b0ba;
}
.hud-streak.hot { color: #ffc14d; }

.hud-meter {
  position: absolute; left: calc(50% + 72px); top: 50%;
  width: 14px; height: 240px;
  transform: translateY(-50%);
  background: rgba(18, 22, 28, 0.55);
  border-radius: 7px;
  opacity: 0;
  transition: opacity 0.12s ease;
}
.hud-meter.visible { opacity: 1; }
.hud-meter-fill {
  position: absolute; left: 3px; right: 3px; bottom: 3px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.92);
}
.hud-meter-band {
  position: absolute; left: 3px; right: 3px;
  border-radius: 4px;
}
.hud-meter-good { background: rgba(235, 205, 100, 0.45); }
.hud-meter-perfect { background: rgba(90, 220, 125, 0.8); }

.hud-toast {
  position: absolute; left: 50%; top: 18%;
  transform: translate(-50%, -10px);
  font-size: 28px; font-weight: 700; letter-spacing: 0.06em;
  text-shadow: 0 2px 6px rgba(0, 0, 0, 0.55);
  white-space: nowrap;
  opacity: 0;
  transition: opacity 0.3s ease, transform 0.3s ease;
}
.hud-toast.show { opacity: 1; transform: translate(-50%, 0); }
.hud-toast--perfect { color: #5edc7d; }
.hud-toast--good { color: #ffffff; }
.hud-toast--early { color: #ffa14d; }
.hud-toast--late { color: #ff6b52; }
.hud-toast--score { color: #ffffff; }
.hud-toast--oob { color: #ff8a70; }
.hud-toast--bot { color: #b9c3cf; font-size: 22px; }
.hud-toast-swish {
  color: #ffd75e;
  text-shadow: 0 0 10px rgba(255, 200, 60, 0.75);
}

.hud-controls {
  position: absolute; left: 50%; top: 50%;
  transform: translate(-50%, -50%) scale(0.98);
  padding: 18px 24px;
  background: rgba(18, 22, 28, 0.78);
  border-radius: 12px;
  opacity: 0;
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.hud-controls.visible { opacity: 1; transform: translate(-50%, -50%) scale(1); }
.hud-controls-title {
  margin-bottom: 12px;
  font-size: 13px; font-weight: 700; letter-spacing: 0.18em;
  text-align: center; color: #a8b0ba;
}
.hud-controls-grid {
  display: grid; grid-template-columns: auto auto;
  gap: 6px 18px;
  font-size: 14px;
}
.hud-key { font-weight: 600; text-align: right; color: #ffffff; }
.hud-action { color: #c4cad2; }
.hud-key.pending, .hud-action.pending { opacity: 0.4; }

.hud-hint {
  position: absolute; left: 50%; top: 58%;
  transform: translateX(-50%);
  padding: 8px 18px;
  background: rgba(18, 22, 28, 0.55);
  border-radius: 8px;
  font-size: 15px; letter-spacing: 0.03em;
  animation: hud-hint-pulse 2.4s ease-in-out infinite;
}
.hud-hint.hidden { display: none; }
@keyframes hud-hint-pulse {
  0%, 100% { opacity: 0.95; }
  50% { opacity: 0.6; }
}
`;
