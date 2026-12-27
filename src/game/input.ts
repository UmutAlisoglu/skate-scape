/** Keyboard state with one-shot presses/releases and focus-loss cleanup. On-screen controls hold the same keys (touch.ts). */
export class GameInput {
  private held = new Set<string>();
  private pressed = new Set<string>();
  private released = new Set<string>();

  constructor() {
    addEventListener('keydown', (event) => {
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName))) return;
      if (event.code === 'Space' || event.code.startsWith('Arrow') || (event.code === 'Tab' && !(event.target instanceof HTMLButtonElement))) event.preventDefault();
      this.hold(event.code);
    });
    addEventListener('keyup', (event) => this.lift(event.code));
    addEventListener('blur', () => this.clear());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clear();
    });
  }

  hold(code: string) { if (!this.held.has(code)) this.pressed.add(code); this.held.add(code); }
  lift(code: string) { if (this.held.delete(code)) this.released.add(code); }
  /** a press without holding (menu buttons on a touch screen) */
  tap(code: string) { this.pressed.add(code); }
  has(code: string) { return this.held.has(code); }
  takePress(code: string) { return this.pressed.delete(code); }
  takeRelease(code: string) { return this.released.delete(code); }
  clear() { this.held.clear(); this.pressed.clear(); this.released.clear(); }
}
