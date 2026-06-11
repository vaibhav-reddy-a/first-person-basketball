import { CONFIG } from '../config';

/**
 * Fixed-timestep accumulator loop. Physics/gameplay step at a constant rate
 * regardless of display refresh; rendering receives the interpolation alpha.
 */
export class FixedLoop {
  private acc = 0;
  private last = 0;
  private running = false;

  constructor(
    private readonly onFixed: (dt: number) => void,
    private readonly onFrame: (dt: number, alpha: number) => void,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    const p = CONFIG.physics;

    let frameDt = (now - this.last) / 1000;
    this.last = now;
    if (frameDt > p.maxFrameTime) frameDt = p.maxFrameTime;
    this.acc += frameDt;

    let steps = 0;
    while (this.acc >= p.fixedDt && steps < p.maxSubSteps) {
      this.onFixed(p.fixedDt);
      this.acc -= p.fixedDt;
      steps += 1;
    }
    // If we hit the substep cap, drop the backlog rather than spiraling.
    if (this.acc >= p.fixedDt) this.acc %= p.fixedDt;

    this.onFrame(frameDt, this.acc / p.fixedDt);
    requestAnimationFrame(this.tick);
  };
}
