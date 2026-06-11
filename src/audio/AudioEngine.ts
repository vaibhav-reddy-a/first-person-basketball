import { CONFIG } from '../config';
import type { EngineContext, GameSystem, Surface } from '../engine/types';
import {
  createNoiseBuffer,
  playBackboardThud,
  playBodyThump,
  playCatch,
  playFloorBounce,
  playFootstep,
  playLanding,
  playRespawnBlip,
  playRimClank,
  playSwish,
} from './synths';

/**
 * Owns the AudioContext + master gain and drives all synthesized sounds from
 * GameEvents. Imports nothing from gameplay modules — deleting this system
 * (or running before the first user gesture) silently no-ops.
 */
export class AudioEngine implements GameSystem {
  private audioCtx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private lastMasterVolume = -1;

  init(ctx: EngineContext): void {
    // Browsers block audio until a user gesture, so the context is created
    // lazily on the first interaction (one-shot listeners).
    const unlock = (): void => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      this.ensureContext();
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);

    ctx.events.on('ball:bounce', (p) => this.onBounce(p.impactSpeed, p.surface));
    ctx.events.on('shot:scored', (p) => {
      const out = this.out();
      if (out) {
        // Per-trigger gain so swishVolume is tunable live without touching
        // the synth internals.
        const g = out.audioCtx.createGain();
        g.gain.value = CONFIG.audio.swishVolume;
        g.connect(out.master);
        playSwish(out.audioCtx, g, { swish: p.swish, noise: out.noise });
      }
    });
    ctx.events.on('ball:grabbed', () => {
      const out = this.out();
      if (out) playCatch(out.audioCtx, out.master, { noise: out.noise });
    });
    ctx.events.on('ball:stolen', () => {
      const out = this.out();
      if (out) playCatch(out.audioCtx, out.master, { noise: out.noise });
    });
    ctx.events.on('player:footstep', (p) => {
      const out = this.out();
      if (out) {
        playFootstep(out.audioCtx, out.master, {
          volume: CONFIG.audio.footstepVolume,
          speed: p.speed,
          noise: out.noise,
        });
      }
    });
    ctx.events.on('player:landed', (p) => {
      const out = this.out();
      if (out) {
        playLanding(out.audioCtx, out.master, {
          gain: this.impactGain(p.impactSpeed),
          noise: out.noise,
        });
      }
    });
    ctx.events.on('ball:respawned', () => {
      const out = this.out();
      if (out) playRespawnBlip(out.audioCtx, out.master);
    });
  }

  fixedUpdate(_dt: number): void {}

  update(_dt: number, _alpha: number): void {
    if (!this.audioCtx || !this.master) return;
    // Re-read every frame so a future debug-panel slider works live.
    const volume = CONFIG.audio.masterVolume;
    if (volume !== this.lastMasterVolume) {
      // setTargetAtTime instead of a bare .value jump: the master carries live
      // signal, and a step change would click / zipper while sliding.
      this.master.gain.setTargetAtTime(volume, this.audioCtx.currentTime, 0.03);
      this.lastMasterVolume = volume;
    }
  }

  private ensureContext(): void {
    if (!this.audioCtx) {
      this.audioCtx = new AudioContext();
      this.master = this.audioCtx.createGain();
      this.master.gain.value = CONFIG.audio.masterVolume;
      this.lastMasterVolume = CONFIG.audio.masterVolume;
      // Gentle master compression: dribble + footsteps + rim hits stack up;
      // this keeps simultaneous impacts from clipping harshly.
      const comp = this.audioCtx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.knee.value = 24;
      comp.ratio.value = 4;
      this.master.connect(comp);
      comp.connect(this.audioCtx.destination);
      this.noise = createNoiseBuffer(this.audioCtx);
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
  }

  /** Output bundle when the context is unlocked and running; null otherwise. */
  private out(): { audioCtx: AudioContext; master: GainNode; noise: AudioBuffer } | null {
    if (!this.audioCtx || !this.master || !this.noise) return null;
    if (this.audioCtx.state !== 'running') return null;
    return { audioCtx: this.audioCtx, master: this.master, noise: this.noise };
  }

  private impactGain(impactSpeed: number): number {
    return Math.min(1, impactSpeed / CONFIG.audio.bounceRefSpeed);
  }

  private onBounce(impactSpeed: number, surface: Surface): void {
    const out = this.out();
    if (!out) return;
    const gain = this.impactGain(impactSpeed);
    switch (surface) {
      case 'floor': {
        const a = CONFIG.audio;
        playFloorBounce(out.audioCtx, out.master, {
          freq: a.bounceMinPitch + impactSpeed * a.bouncePitchPerSpeed,
          gain,
          noise: out.noise,
        });
        break;
      }
      case 'rim':
        playRimClank(out.audioCtx, out.master, { gain, noise: out.noise });
        break;
      case 'backboard':
        playBackboardThud(out.audioCtx, out.master, { gain, noise: out.noise });
        break;
      case 'body':
        playBodyThump(out.audioCtx, out.master, { gain, noise: out.noise });
        break;
    }
  }
}
