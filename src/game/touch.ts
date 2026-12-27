import type { GameInput } from './input.ts';

/** What the on-screen buttons do right now: skating, on foot, placing obstacles, or nothing (menus, replays). */
export type TouchMode = 'skate' | 'walk' | 'drop' | 'off';

/** Stick travel in CSS pixels, its dead zone, and how far it must tilt to push, brake or step sideways (0-1). */
export const STICK = { radius: 54, dead: 0.14, push: 0.32, brake: 0.45, side: 0.38 };

/** What a drag from the stick's centre means: analog steering (left positive, as in SkateInput) and direction keys. */
export function readStick(dx: number, dy: number) {
  const x = Math.max(-1, Math.min(1, dx / STICK.radius)), y = Math.max(-1, Math.min(1, dy / STICK.radius)), size = Math.abs(x);
  return {
    steer: size <= STICK.dead ? 0 : -Math.sign(x) * (size - STICK.dead) / (1 - STICK.dead),
    up: y < -STICK.push, down: y > STICK.brake, left: x < -STICK.side, right: x > STICK.side,
  };
}

/** Key names in hints, as the on-screen control that does the same. */
const LABELS: Record<string, string> = { Space: 'Ollie', Q: 'Flip', E: 'Shove', C: 'Grab', M: 'Manual', Shift: 'Revert', G: 'Surge', W: '▲', S: '▼', A: '◀', D: '▶' };
export const touchLabel = (key: string) => LABELS[key] ?? key;
/** Names the button in texts written for the keyboard. */
export const touchText = (text: string) => text.replace(/\bSpace\b/g, 'Ollie').replace(' (G)', '');
/** Rewrites a hint for touch: control names, and no "Shift +" (the trick buttons do specials by themselves). */
export function touchHint<T extends string | { key: string }>(parts: readonly T[]): (string | { key: string })[] {
  const out: (string | { key: string })[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (typeof part === 'string') {
      // the button already says it: "[Ollie] ollie out" reads "[Ollie] out"
      const before = out[out.length - 1];
      out.push(typeof before === 'object' ? part.replace(new RegExp(`^ ${before.key}(-it)?\\b`, 'i'), '') : part); continue;
    }
    if (part.key === 'Shift' && parts[i + 1] === '+') { i++; continue; }
    out.push({ key: touchLabel(part.key) });
  }
  return out;
}

const phone = () => matchMedia('(hover: none) and (pointer: coarse)').matches;
/** Phones and tablets, or a browser asked to save data: download only what the game needs (?data=full|lite forces one). */
export function prefersLiteDownload() {
  const asked = new URLSearchParams(location.search).get('data');
  if (asked === 'full' || asked === 'lite') return asked === 'lite';
  return phone() || !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
}

interface Button { code: string; label: string; id: string; modes: TouchMode[] }
const BUTTONS: Button[] = [
  { code: 'Space', label: 'Ollie', id: 'main', modes: ['skate'] },
  { code: 'KeyQ', label: 'Flip', id: 'flip', modes: ['skate'] },
  { code: 'KeyE', label: 'Shove', id: 'shove', modes: ['skate'] },
  { code: 'KeyC', label: 'Grab', id: 'grab', modes: ['skate'] },
  { code: 'KeyM', label: 'Manual', id: 'manual', modes: ['skate'] },
  { code: 'ShiftLeft', label: 'Revert', id: 'catch', modes: ['skate'] },
  { code: 'KeyG', label: 'Surge', id: 'surge', modes: ['skate'] },
  { code: 'ShiftLeft', label: 'Run', id: 'main', modes: ['walk'] },
  { code: 'KeyF', label: 'Skate', id: 'flip', modes: ['walk'] },
  { code: 'KeyR', label: 'Outfit', id: 'shove', modes: ['walk'] },
  { code: 'KeyG', label: 'Body', id: 'grab', modes: ['walk'] },
  { code: 'Space', label: 'Place', id: 'main', modes: ['drop'] },
  { code: 'KeyQ', label: 'Turn ↺', id: 'flip', modes: ['drop'] },
  { code: 'KeyE', label: 'Turn ↻', id: 'shove', modes: ['drop'] },
  { code: 'next', label: 'Next', id: 'grab', modes: ['drop'] },
  { code: 'Backspace', label: 'Remove', id: 'catch', modes: ['drop'] },
  { code: 'KeyB', label: 'Done', id: 'manual', modes: ['drop'] },
];
/** the "more" sheet: everything else the keyboard does */
const MORE: [code: string, label: string][] = [
  ['KeyT', 'Teleport'], ['Tab', 'World map'], ['KeyB', 'Place obstacles'], ['KeyF', 'Walk / skate'],
  ['KeyZ', 'Set marker'], ['KeyX', 'Back to marker'], ['KeyV', 'Free camera'], ['KeyP', 'Training grounds'],
];
const TRICKS = new Set(['KeyQ', 'KeyE', 'KeyC']);

/**
 * On-screen controls: a stick that appears under the left thumb and trick buttons under the right one. They hold the
 * keyboard's keys, so everything the game does with keys works by touch. Dragging anywhere else turns the camera.
 */
export class TouchControls {
  /** the player is using a touch screen (a key press switches back) */
  active = false;
  /** analog steering while skating, left positive */
  steer = 0;
  private readonly root = document.createElement('div');
  private readonly base = document.createElement('div');
  private readonly knob = document.createElement('i');
  private readonly action = document.createElement('button');
  private readonly sheet = document.createElement('div');
  private readonly buttons: { el: HTMLElement; def: Button }[] = [];
  private readonly catchButton: HTMLElement;
  private readonly surgeButton: HTMLElement;
  private mode: TouchMode | null = null;
  private stick: { id: number; x: number; y: number; dx: number; dy: number } | null = null;
  private stickKeys = new Set<string>();
  private specialReady = false;
  /** a trick button is down, or went down since the last read, with the special bar full */
  private specialHeld = 0; private specialTapped = false;

  constructor(private keys: GameInput, private actions: { pause(): void; next(): void; changed(active: boolean): void }) {
    this.root.id = 'touch'; this.root.hidden = true;
    const zone = document.createElement('div'); zone.className = 'stick-zone';
    this.base.className = 'stick'; this.base.append(this.knob); this.root.append(zone, this.base);
    this.bindStick(zone);
    for (const def of BUTTONS) this.buttons.push({ el: this.addButton(def), def });
    const find = (label: string) => this.buttons.find((b) => b.def.label === label)!.el;
    this.catchButton = find('Revert'); this.surgeButton = find('Surge');
    this.action.className = 'touch-action'; this.action.type = 'button'; this.action.hidden = true;
    this.action.onclick = () => this.keys.tap('Enter'); this.root.append(this.action);

    const bar = document.createElement('div'); bar.className = 'touch-bar';
    const tool = (label: string, name: string, run: () => void) => {
      const el = document.createElement('button'); el.type = 'button'; el.textContent = label; el.setAttribute('aria-label', name); el.onclick = run; bar.append(el);
    };
    tool('Ⅱ', 'Pause', () => { this.sheet.hidden = true; this.actions.pause(); });
    tool('Replay', 'Replay and save a video', () => { this.sheet.hidden = true; this.keys.tap('Backspace'); });
    tool('⋯', 'More', () => { this.sheet.hidden = !this.sheet.hidden; });
    this.sheet.className = 'touch-sheet'; this.sheet.hidden = true;
    for (const [code, label] of MORE) {
      const el = document.createElement('button'); el.type = 'button'; el.textContent = label;
      el.onclick = () => { this.sheet.hidden = true; this.keys.tap(code); }; this.sheet.append(el);
    }
    if (document.fullscreenEnabled) {
      const el = document.createElement('button'); el.type = 'button'; el.textContent = 'Full screen';
      el.onclick = () => { this.sheet.hidden = true; void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}); };
      this.sheet.append(el);
    }
    this.root.append(bar, this.sheet); document.body.append(this.root);
    // no text selection, long-press menu or page zoom under the thumbs
    this.root.addEventListener('contextmenu', (event) => event.preventDefault());
    document.addEventListener('gesturestart', (event) => event.preventDefault());

    addEventListener('pointerdown', (event) => { if (event.pointerType === 'touch') this.setActive(true); }, true);
    addEventListener('keydown', (event) => { if (event.isTrusted && /^(Key|Arrow|Space)/.test(event.code)) this.setActive(false); });
    addEventListener('blur', () => this.release());
    this.setActive(phone());
  }

  private setActive(active: boolean) {
    if (active === this.active) return;
    this.active = active; document.body.classList.toggle('touch', active);
    if (!active) this.release();
    this.actions.changed(active);
  }

  private bindStick(zone: HTMLElement) {
    zone.addEventListener('pointerdown', (event) => {
      if (this.stick) return;
      event.preventDefault(); zone.setPointerCapture(event.pointerId);
      this.stick = { id: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, dy: 0 };
      this.base.style.left = `${event.clientX}px`; this.base.style.top = `${event.clientY}px`; this.base.classList.add('on');
      this.knob.style.transform = '';
    });
    zone.addEventListener('pointermove', (event) => {
      if (event.pointerId !== this.stick?.id) return;
      const s = this.stick, dx = event.clientX - s.x, dy = event.clientY - s.y, reach = Math.min(1, STICK.radius / (Math.hypot(dx, dy) || 1));
      s.dx = dx; s.dy = dy; this.knob.style.transform = `translate(${dx * reach}px, ${dy * reach}px)`;
    });
    const end = (event: PointerEvent) => { if (event.pointerId === this.stick?.id) this.dropStick(); };
    zone.addEventListener('pointerup', end); zone.addEventListener('pointercancel', end); zone.addEventListener('lostpointercapture', end);
  }
  private dropStick() {
    this.stick = null; this.steer = 0;
    for (const code of this.stickKeys) this.keys.lift(code);
    this.stickKeys.clear();
    this.base.classList.remove('on'); this.base.style.left = this.base.style.top = this.knob.style.transform = '';
  }

  private addButton(def: Button) {
    const el = document.createElement('button'); el.type = 'button'; el.className = `touch-button at-${def.id}`; el.textContent = def.label; el.hidden = true;
    let down: { id: number; special: boolean } | null = null;
    el.addEventListener('pointerdown', (event) => {
      if (down) return;
      event.preventDefault(); el.setPointerCapture(event.pointerId); el.classList.add('down');
      down = { id: event.pointerId, special: def.modes[0] === 'skate' && TRICKS.has(def.code) && this.specialReady };
      if (down.special) { this.specialHeld++; this.specialTapped = true; }
      if (def.code === 'next') this.actions.next(); else this.keys.hold(def.code);
    });
    const end = (event: PointerEvent) => {
      if (event.pointerId !== down?.id) return;
      if (down.special) this.specialHeld--;
      down = null; el.classList.remove('down'); this.keys.lift(def.code);
    };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end); el.addEventListener('lostpointercapture', end);
    this.root.append(el);
    return el;
  }
  /** Lets go of everything (a menu opened, the window lost focus). */
  private release() { this.dropStick(); this.sheet.hidden = true; }

  /** True while a trick button should do its special trick. Read once a frame. */
  takeSpecial() { const special = this.specialHeld > 0 || this.specialTapped; this.specialTapped = false; return special; }

  /** Call every frame before reading input. `action` names what Enter would do here (start a race, climb a tower). */
  update(mode: TouchMode, state: { special: boolean; grounded: boolean; surge: number; action: string | null }) {
    if (!this.active) mode = 'off';
    if (mode !== this.mode) {
      this.mode = mode; this.root.hidden = mode === 'off';
      if (mode === 'off') this.release();
      for (const { el, def } of this.buttons) el.hidden = !def.modes.includes(mode);
    }
    if (mode === 'off') return;
    this.specialReady = state.special;
    this.root.classList.toggle('special', state.special);
    const caption = (el: HTMLElement, text: string) => { if (el.textContent !== text) el.textContent = text; };
    caption(this.catchButton, state.grounded ? 'Revert' : 'Catch');
    caption(this.surgeButton, state.surge > 0 ? String(Math.ceil(state.surge)) : 'Surge'); this.surgeButton.classList.toggle('waiting', state.surge > 0);
    this.action.hidden = !state.action; if (state.action) caption(this.action, state.action);
    if (!this.stick) return;
    const s = readStick(this.stick.dx, this.stick.dy), skating = mode === 'skate';
    this.steer = skating ? s.steer : 0;
    const set = (code: string, on: boolean) => {
      if (on) { this.keys.hold(code); this.stickKeys.add(code); } else if (this.stickKeys.delete(code)) this.keys.lift(code);
    };
    set('KeyW', s.up); set('KeyS', s.down); set('KeyA', !skating && s.left); set('KeyD', !skating && s.right);
  }
}
