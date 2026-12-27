import { canRecordClips, type Clip } from './clip.ts';

export interface ReplayBarActions { toggle(): void; faster(): void; slower(): void; seek(fraction: number): void; save(): void; close(): void }
export interface ReplayView { at: number; length: number; speed: number; playing: boolean; tricks: string; combo: string; recording: boolean }

/** The replay's controls (buttons for thumbs and mice, keys on the line below) and the finished video's panel. */
export class ReplayBar {
  private readonly bar = document.createElement('div');
  private readonly panel = document.createElement('div');
  private readonly time: HTMLElement; private readonly title: HTMLElement; private readonly play: HTMLButtonElement; private readonly save: HTMLButtonElement;
  private readonly slider: HTMLInputElement; private readonly tricks: HTMLElement; private readonly combo: HTMLElement; private readonly note: HTMLElement;
  private url = '';

  constructor(private actions: ReplayBarActions) {
    this.bar.id = 'replay'; this.bar.hidden = true;
    this.bar.innerHTML = '<div class="replay-combo"><em></em><strong></strong></div><div class="replay-head"><b></b><span></span></div><input class="replay-track" type="range" min="0" max="1000" value="0" aria-label="Position in the replay"><div class="replay-buttons"></div><p class="replay-note" role="status" hidden></p><div class="replay-keys">Space play/pause · A/D scrub · W/S speed · V save video · drag to orbit · Backspace back to skating</div>';
    const get = <T extends HTMLElement>(selector: string) => this.bar.querySelector<T>(selector)!;
    this.title = get('.replay-head b'); this.time = get('.replay-head span'); this.slider = get('input'); this.tricks = get('em'); this.combo = get('strong'); this.note = get('.replay-note');
    const row = get('.replay-buttons');
    const button = (label: string, name: string, run: () => void) => {
      const el = document.createElement('button'); el.type = 'button'; el.textContent = label; el.setAttribute('aria-label', name);
      // (a focused button would take Space for itself)
      el.onclick = () => { el.blur(); run(); }; row.append(el); return el;
    };
    this.play = button('Pause', 'Play or pause', () => actions.toggle());
    button('Slower', 'Slower', () => actions.slower()); button('Faster', 'Faster', () => actions.faster());
    this.save = button('Save video', 'Save this replay as a video', () => actions.save()); this.save.className = 'primary';
    button('Close', 'Back to skating', () => actions.close());
    this.slider.oninput = () => actions.seek(Number(this.slider.value) / 1000); this.slider.onchange = () => this.slider.blur();
    this.panel.id = 'clip-panel'; this.panel.hidden = true;
    document.body.append(this.bar, this.panel);
  }

  update(view: ReplayView | null) {
    this.bar.hidden = !view || !this.panel.hidden; document.body.classList.toggle('replaying', !!view);
    if (!view) { this.closeClip(); this.say(''); return; }
    const text = (el: HTMLElement, value: string) => { if (el.textContent !== value) el.textContent = value; };
    this.bar.classList.toggle('recording', view.recording);
    text(this.title, view.recording ? '● SAVING VIDEO' : '● REPLAY');
    text(this.time, view.recording ? `${Math.max(0, Math.ceil(view.length - view.at))} s left` : `${view.speed}× · ${view.at.toFixed(1)} / ${view.length.toFixed(1)} s`);
    text(this.play, view.playing ? 'Pause' : 'Play'); text(this.save, view.recording ? 'Cancel' : 'Save video');
    text(this.tricks, view.tricks); text(this.combo, view.combo);
    if (document.activeElement !== this.slider) this.slider.value = String(Math.round((view.at / Math.max(0.01, view.length)) * 1000));
  }
  /** One line under the buttons (why a video could not be saved). */
  say(message: string) { this.note.textContent = message; this.note.hidden = !message; }
  get canSave() { return canRecordClips(); }
  get showingClip() { return !this.panel.hidden; }

  /** Shows the finished video with Share (phones) and Download. */
  showClip(clip: Clip) {
    this.closeClip(); this.url = URL.createObjectURL(clip.blob);
    const file = new File([clip.blob], clip.name, { type: clip.blob.type });
    const video = document.createElement('video'); video.src = this.url; video.controls = true; video.loop = true; video.playsInline = true; video.muted = true; video.autoplay = true;
    const actions = document.createElement('div'); actions.className = 'replay-buttons';
    const note = document.createElement('p'); note.textContent = `Your replay, ${(clip.blob.size / 1e6).toFixed(1)} MB. It stays on this device until you share it.`;
    if (navigator.canShare?.({ files: [file] })) {
      const share = document.createElement('button'); share.type = 'button'; share.className = 'primary'; share.textContent = 'Share';
      share.onclick = () => { navigator.share({ files: [file] }).catch((error: Error) => { if (error.name !== 'AbortError') note.textContent = 'Sharing did not work here. Download the video instead.'; }); };
      actions.append(share);
    }
    const download = document.createElement('a'); download.href = this.url; download.download = clip.name; download.textContent = 'Download';
    const back = document.createElement('button'); back.type = 'button'; back.textContent = 'Back to replay'; back.onclick = () => this.closeClip();
    const skate = document.createElement('button'); skate.type = 'button'; skate.textContent = 'Keep skating'; skate.onclick = () => this.actions.close();
    actions.append(download, back, skate); this.panel.replaceChildren(video, actions, note); this.panel.hidden = false;
  }
  closeClip() {
    if (this.panel.hidden) return;
    this.panel.hidden = true; this.panel.replaceChildren(); URL.revokeObjectURL(this.url);
  }
}
