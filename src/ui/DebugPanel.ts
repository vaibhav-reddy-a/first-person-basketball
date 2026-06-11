import GUI from 'lil-gui';
import { CONFIG } from '../config';
import type { EngineContext, GameSystem } from '../engine/types';

/**
 * P toggles a lil-gui panel bound directly to CONFIG. Only values that are
 * read at point of use are listed — anything baked into colliders/world at
 * startup (gravity, restitution) is deliberately absent so the panel never
 * lies. Uses its own keydown listener so it works while the game is paused.
 */
export class DebugPanel implements GameSystem {
  private gui!: GUI;

  init(_ctx: EngineContext): void {
    this.gui = new GUI({ title: 'tuning (P)' });
    this.gui.domElement.style.cssText = 'position:fixed;left:10px;top:10px;z-index:30;';
    this.gui.hide();

    const f = (name: string): GUI => this.gui.addFolder(name).close();

    const meter = f('shot meter');
    meter.add(CONFIG.meter, 'perfectCenter', 0.5, 0.95, 0.01);
    meter.add(CONFIG.meter, 'perfectHalfBase', 0.01, 0.15, 0.005);
    meter.add(CONFIG.meter, 'goodHalfBase', 0.05, 0.3, 0.005);
    meter.add(CONFIG.meter, 'chargeTimeNear', 0.4, 2.5, 0.05);
    meter.add(CONFIG.meter, 'chargeTimeFar', 0.3, 2, 0.05);
    meter.add(CONFIG.meter, 'contestWindowPenalty', 0.2, 1, 0.05);

    const shot = f('shot flight');
    shot.add(CONFIG.shot, 'launchAngleNearDeg', 40, 70, 1);
    shot.add(CONFIG.shot, 'launchAngleFarDeg', 38, 60, 1);
    shot.add(CONFIG.shot, 'speedErrorScale', 0, 0.15, 0.005);
    shot.add(CONFIG.shot, 'angleErrorScaleDeg', 0, 6, 0.25);
    shot.add(CONFIG.shot, 'backspinRadPerSec', 0, 25, 0.5);

    const steal = f('steals');
    steal.add(CONFIG.steal, 'reach', 0.5, 1.6, 0.05);
    steal.add(CONFIG.steal, 'defenderChance', 0, 1, 0.05);
    steal.add(CONFIG.steal, 'defenderIntervalSec', 0.2, 2, 0.1);
    steal.add(CONFIG.steal, 'idleRampPerSec', 0, 0.5, 0.01);
    steal.add(CONFIG.steal, 'playerDwellSec', 0.5, 6, 0.25);

    const defender = f('defender');
    defender.add(CONFIG.defender, 'speed', 3, 8, 0.1);
    defender.add(CONFIG.defender, 'guardOffset', 0.8, 3, 0.1);
    defender.add(CONFIG.defender, 'contestRadius', 1, 4, 0.1);

    const bot = f('bots');
    bot.add(CONFIG.bot, 'jogSpeed', 2, 6, 0.1);
    bot.add(CONFIG.bot, 'shootMaxDist', 4, 10, 0.25);
    bot.add(CONFIG.bot, 'makeProbNear', 0, 1, 0.05);
    bot.add(CONFIG.bot, 'makeProbFar', 0, 1, 0.05);
    bot.add(CONFIG.bot, 'callDelaySec', 0.5, 5, 0.25);

    const player = f('player');
    player.add(CONFIG.player, 'walkSpeed', 2, 7, 0.1);
    player.add(CONFIG.player, 'sprintSpeed', 4, 10, 0.1);
    player.add(CONFIG.player, 'jumpSpeed', 2.5, 6, 0.1);
    player.add(CONFIG.player, 'mouseSensitivity', 0.0005, 0.006, 0.0001);

    const feel = f('possession & catch');
    feel.add(CONFIG.possession, 'dribblePeriodSec', 0.4, 1.5, 0.05);
    feel.add(CONFIG.possession, 'dribbleTopY', 0.6, 1.2, 0.05);
    feel.add(CONFIG.catch, 'radius', 0.3, 1.2, 0.05);
    feel.add(CONFIG.catch, 'ahead', 0.4, 1.5, 0.05);

    const arms = f('arms');
    arms.add(CONFIG.arms, 'poseSpringOmega', 4, 30, 0.5);
    arms.add(CONFIG.arms, 'bobAmpY', 0, 0.06, 0.002);
    arms.add(CONFIG.arms, 'lagTrail', 0, 1.5, 0.05);
    arms.add(CONFIG.arms, 'lagYawMax', 0, 0.4, 0.01);

    const audio = f('audio');
    audio.add(CONFIG.audio, 'masterVolume', 0, 1, 0.02);
    audio.add(CONFIG.audio, 'swishVolume', 0, 1.5, 0.05);
    audio.add(CONFIG.audio, 'footstepVolume', 0, 0.6, 0.02);

    // Own listener: the input system's presses are consumed by fixed steps,
    // which don't run while paused — and tuning mid-pause is the point.
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyP') {
        if (this.gui._hidden) this.gui.show();
        else this.gui.hide();
      }
    });
  }

  fixedUpdate(_dt: number): void {}

  update(_dt: number, _alpha: number): void {}
}
