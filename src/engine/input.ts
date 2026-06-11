/**
 * Keyboard state snapshot. Presses are edge-triggered and consumed by gameplay
 * in fixedUpdate; the engine clears unconsumed presses after each fixed step so
 * a press is seen by exactly one step. Pointer-lock mouse look arrives in M2.
 */
export class InputState {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();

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
    });
  }

  isDown(code: string): boolean {
    return this.down.has(code);
  }

  /** Returns true at most once per physical key press. */
  consumePress(code: string): boolean {
    return this.pressed.delete(code);
  }

  /** Called by the engine after each fixed step. */
  postFixedStep(): void {
    this.pressed.clear();
  }
}
