/**
 * Keyboard + pointer-lock mouse state. Key presses are edge-triggered and
 * consumed by gameplay in fixedUpdate; the engine clears unconsumed presses
 * after each fixed step so a press is seen by exactly one step. Mouse deltas
 * accumulate between render frames and are consumed once per frame by the
 * look controller (per-frame for input latency; movement stays fixed-step).
 */
export class InputState {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  private readonly mouseDown = new Set<number>();
  private readonly mousePressed = new Set<number>();
  private mouseDx = 0;
  private mouseDy = 0;
  private lockTarget: HTMLElement | null = null;
  private lastUnlockTime = -Infinity;

  attach(target: Window): void {
    target.addEventListener('keydown', (e) => {
      if (!e.repeat) {
        this.down.add(e.code);
        this.pressed.add(e.code);
      }
    });
    target.addEventListener('keyup', (e) => {
      this.down.delete(e.code);
    });
    target.addEventListener('blur', () => {
      this.down.clear();
      this.pressed.clear();
      this.mouseDown.clear();
      this.mousePressed.clear();
    });
  }

  attachPointer(canvas: HTMLCanvasElement): void {
    this.lockTarget = canvas;
    canvas.addEventListener('click', () => {
      if (this.pointerLocked) return;
      // Chrome rejects re-lock requests within ~1.3s of an Esc exit; an
      // uncaught rejection here leaves lock state looking stuck.
      if (performance.now() - this.lastUnlockTime < 1300) return;
      try {
        const p = canvas.requestPointerLock() as Promise<void> | undefined;
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {
        // Some browsers throw synchronously; the next click retries.
      }
    });
    // Belt and braces: if the browser delivers Escape while locked, exit
    // explicitly rather than relying on the built-in handler.
    document.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.pointerLocked) document.exitPointerLock();
    });
    document.addEventListener('mousemove', (e) => {
      if (this.pointerLocked) {
        this.mouseDx += e.movementX;
        this.mouseDy += e.movementY;
      }
    });
    document.addEventListener('mousedown', (e) => {
      if (this.pointerLocked) {
        this.mouseDown.add(e.button);
        this.mousePressed.add(e.button);
      }
    });
    document.addEventListener('mouseup', (e) => {
      this.mouseDown.delete(e.button);
    });
    document.addEventListener('pointerlockchange', () => {
      if (!this.pointerLocked) {
        this.lastUnlockTime = performance.now();
        this.down.clear();
        this.mouseDown.clear();
      }
    });
  }

  get pointerLocked(): boolean {
    return this.lockTarget !== null && document.pointerLockElement === this.lockTarget;
  }

  isDown(code: string): boolean {
    return this.down.has(code);
  }

  /** Returns true at most once per physical key press. */
  consumePress(code: string): boolean {
    return this.pressed.delete(code);
  }

  isMouseDown(button: number): boolean {
    return this.mouseDown.has(button);
  }

  consumeMousePress(button: number): boolean {
    return this.mousePressed.delete(button);
  }

  /** Accumulated look delta since the last call. Call once per render frame. */
  consumeMouseDelta(): { dx: number; dy: number } {
    const d = { dx: this.mouseDx, dy: this.mouseDy };
    this.mouseDx = 0;
    this.mouseDy = 0;
    return d;
  }

  /** Called by the engine after each fixed step. */
  postFixedStep(): void {
    this.pressed.clear();
    this.mousePressed.clear();
  }
}
