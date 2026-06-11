// Pure WebAudio synthesis functions. Each call builds a fresh node graph,
// schedules its envelope, and stops its sources so the whole graph becomes
// collectable — no dangling references between triggers.
//
// Internal sound-shaping constants (partial frequencies, decay times, mix
// levels) live here by design; anything a player would tune (volumes, pitch
// scaling) arrives via params, computed by the caller from CONFIG.audio.

// exponentialRampToValueAtTime cannot reach 0, so envelopes land here instead.
const MIN_GAIN = 1e-4;

export interface FloorBounceParams {
  /** Pre-computed from CONFIG.audio pitch scaling; clamped here. */
  freq: number;
  /** 0..1, already normalized against CONFIG.audio.bounceRefSpeed. */
  gain: number;
  noise: AudioBuffer;
}

export interface ImpactParams {
  /** 0..1 normalized impact strength. */
  gain: number;
  noise: AudioBuffer;
}

export interface SwishParams {
  swish: boolean;
  noise: AudioBuffer;
}

export interface FootstepParams {
  /** Base volume, from CONFIG.audio.footstepVolume. */
  volume: number;
  /** Horizontal speed in m/s from the event payload. */
  speed: number;
  noise: AudioBuffer;
}

/** Shared 1s white-noise buffer; build once per AudioContext and reuse. */
export function createNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const length = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Linear attack then exponential decay. The attack ramp exists to avoid the
 * click a hard 0→peak jump would produce. Returns the envelope end time.
 */
function envelope(
  gain: GainNode,
  t0: number,
  peak: number,
  attack: number,
  decay: number,
): number {
  const end = t0 + attack + decay;
  gain.gain.setValueAtTime(MIN_GAIN, t0);
  gain.gain.linearRampToValueAtTime(Math.max(peak, MIN_GAIN), t0 + attack);
  gain.gain.exponentialRampToValueAtTime(MIN_GAIN, end);
  return end;
}

function noiseSource(ctx: AudioContext, buffer: AudioBuffer): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true; // random start offset may run past the end
  return src;
}

/** Single decaying tone with a downward pitch droop — the basic "thump". */
function thump(
  ctx: AudioContext,
  destination: AudioNode,
  t0: number,
  freq: number,
  peak: number,
  decay: number,
): void {
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, t0);
  // The droop sells the impact; without it the tone reads as a beep.
  osc.frequency.exponentialRampToValueAtTime(freq * 0.65, t0 + decay);
  const g = ctx.createGain();
  const end = envelope(g, t0, peak, 0.004, decay);
  osc.connect(g).connect(destination);
  osc.start(t0);
  osc.stop(end + 0.02);
}

/** Short filtered-noise burst. */
function noiseBurst(
  ctx: AudioContext,
  destination: AudioNode,
  noise: AudioBuffer,
  t0: number,
  filterType: BiquadFilterType,
  freq: number,
  q: number,
  peak: number,
  attack: number,
  decay: number,
): void {
  const src = noiseSource(ctx, noise);
  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.value = freq;
  filter.Q.value = q;
  const g = ctx.createGain();
  const end = envelope(g, t0, peak, attack, decay);
  src.connect(filter).connect(g).connect(destination);
  src.start(t0, Math.random() * 0.5); // decorrelate repeated bursts
  src.stop(end + 0.02);
}

/** Floor bounce: low pitched thump (pitch ∝ impact speed) + leather-snap tick. */
export function playFloorBounce(
  ctx: AudioContext,
  destination: AudioNode,
  params: FloorBounceParams,
): void {
  const t0 = ctx.currentTime;
  const freq = clamp(params.freq, 40, 320);
  thump(ctx, destination, t0, freq, 0.5 * params.gain, 0.16);
  noiseBurst(ctx, destination, params.noise, t0, 'bandpass', 3200, 1.2, 0.07 * params.gain, 0.002, 0.03);
}

// Inharmonic partials in the 1.1–2.6kHz region read instantly as struck iron.
const RIM_PARTIALS = [1140, 1480, 2090, 2630];

/** Rim: metallic clank from detuned inharmonic partials + contact noise. */
export function playRimClank(
  ctx: AudioContext,
  destination: AudioNode,
  params: ImpactParams,
): void {
  const t0 = ctx.currentTime;
  RIM_PARTIALS.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    // Slight random detune per hit so successive clanks don't sound cloned.
    osc.frequency.value = freq * (1 + (Math.random() - 0.5) * 0.012);
    const g = ctx.createGain();
    const peak = (0.2 / Math.pow(i + 1, 0.7)) * params.gain;
    const end = envelope(g, t0, peak, 0.002, 0.32 - i * 0.05);
    osc.connect(g).connect(destination);
    osc.start(t0);
    osc.stop(end + 0.02);
  });
  noiseBurst(ctx, destination, params.noise, t0, 'highpass', 2000, 0.7, 0.05 * params.gain, 0.002, 0.025);
}

/** Backboard: hollow thud — band-passed noise plus a low tone. */
export function playBackboardThud(
  ctx: AudioContext,
  destination: AudioNode,
  params: ImpactParams,
): void {
  const t0 = ctx.currentTime;
  noiseBurst(ctx, destination, params.noise, t0, 'bandpass', 420, 0.9, 0.28 * params.gain, 0.003, 0.16);
  thump(ctx, destination, t0, 175, 0.26 * params.gain, 0.18);
}

/** Body: soft, muffled, quiet. */
export function playBodyThump(
  ctx: AudioContext,
  destination: AudioNode,
  params: ImpactParams,
): void {
  const t0 = ctx.currentTime;
  thump(ctx, destination, t0, 95, 0.1 * params.gain, 0.09);
  noiseBurst(ctx, destination, params.noise, t0, 'lowpass', 300, 0.5, 0.03 * params.gain, 0.003, 0.05);
}

/** Swish: band-passed noise with the filter sweeping downward through the net. */
export function playSwish(
  ctx: AudioContext,
  destination: AudioNode,
  params: SwishParams,
): void {
  const t0 = ctx.currentTime;
  // A perfect swish is the only feedback for a perfect shot — brighter/longer.
  const dur = params.swish ? 0.38 : 0.25;
  const startFreq = params.swish ? 2600 : 2000;
  const peak = params.swish ? 0.3 : 0.14;

  const src = noiseSource(ctx, params.noise);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 1.3;
  bp.frequency.setValueAtTime(startFreq, t0);
  bp.frequency.exponentialRampToValueAtTime(500, t0 + dur);
  const g = ctx.createGain();
  const end = envelope(g, t0, peak, 0.03, dur - 0.03);
  src.connect(bp).connect(g).connect(destination);
  src.start(t0, Math.random() * 0.5);
  src.stop(end + 0.02);
}

/** Catch: soft thump + brief noise, ~80ms total. */
export function playCatch(
  ctx: AudioContext,
  destination: AudioNode,
  params: { noise: AudioBuffer },
): void {
  const t0 = ctx.currentTime;
  thump(ctx, destination, t0, 90, 0.18, 0.07);
  noiseBurst(ctx, destination, params.noise, t0, 'lowpass', 1400, 0.7, 0.06, 0.002, 0.04);
}

// Normalizes payload speed; roughly sprint speed maps to full brightness/gain.
const FOOTSTEP_REF_SPEED = 7;

/** Footstep: very short filtered-noise tap, pitch-randomized per step. */
export function playFootstep(
  ctx: AudioContext,
  destination: AudioNode,
  params: FootstepParams,
): void {
  const t0 = ctx.currentTime;
  const s = clamp(params.speed / FOOTSTEP_REF_SPEED, 0, 1);
  // ±4% pitch wobble so a constant cadence doesn't grate.
  const wobble = 1 + (Math.random() - 0.5) * 0.08;
  noiseBurst(
    ctx,
    destination,
    params.noise,
    t0,
    'bandpass',
    (700 + 500 * s) * wobble,
    0.8,
    params.volume * (0.5 + 0.5 * s),
    0.002,
    0.05,
  );
}

/** Landing: heavier double-tap thud (heel then toe). */
export function playLanding(
  ctx: AudioContext,
  destination: AudioNode,
  params: ImpactParams,
): void {
  const t0 = ctx.currentTime;
  thump(ctx, destination, t0, 90, 0.32 * params.gain, 0.1);
  noiseBurst(ctx, destination, params.noise, t0, 'lowpass', 600, 0.6, 0.08 * params.gain, 0.002, 0.05);
  thump(ctx, destination, t0 + 0.07, 70, 0.18 * params.gain, 0.08);
}

/** Respawn: quiet neutral blip — just enough to register. */
export function playRespawnBlip(ctx: AudioContext, destination: AudioNode): void {
  const t0 = ctx.currentTime;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(520, t0);
  osc.frequency.exponentialRampToValueAtTime(700, t0 + 0.06);
  const g = ctx.createGain();
  const end = envelope(g, t0, 0.08, 0.008, 0.08);
  osc.connect(g).connect(destination);
  osc.start(t0);
  osc.stop(end + 0.02);
}
