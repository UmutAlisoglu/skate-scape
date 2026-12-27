/** A finished video of the replay, ready to share or download. */
export interface Clip { blob: Blob; name: string }

/** Longest side of a clip in pixels (`light` on phones that had to lower their resolution to keep up), its frame rate and its bit rate (about 12 MB for 20 seconds). */
export const CLIP = { side: 1280, light: 960, fps: 30, bits: 5_000_000 };
/** In order of preference: MP4 opens everywhere (phones, chat apps), WebM is what Firefox records. */
const FORMATS = [
  'video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1.42E01F,opus', 'video/mp4',
  'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm',
];

/** The format this browser records, or null when it can't record video. */
export function clipFormat(supported: ((type: string) => boolean) | null = typeof MediaRecorder === 'undefined' ? null : (type) => MediaRecorder.isTypeSupported(type)) {
  const mime = supported && FORMATS.find(supported);
  return mime ? { mime, extension: mime.startsWith('video/mp4') ? 'mp4' : 'webm' } : null;
}
/** Clip size for a screen: its shape, the longest side at `side`, both sides multiples of 16 (phone encoders insist). */
export function clipSize(width: number, height: number, side = CLIP.side) {
  const scale = side / Math.max(width, height), round = (n: number) => Math.max(16, Math.round((n * scale) / 16) * 16);
  return { width: round(width), height: round(height) };
}
export const canRecordClips = () => !!clipFormat() && typeof HTMLCanvasElement.prototype.captureStream === 'function';

/**
 * Records the replay as it plays: each drawn frame is copied to a canvas with the combo and the game's name on it, and
 * the browser's own MediaRecorder encodes that with the replay's sound. Nothing leaves the device.
 */
export class ClipRecorder {
  readonly width: number; readonly height: number;
  private readonly canvas = document.createElement('canvas');
  private readonly context: CanvasRenderingContext2D;
  private readonly recorder: MediaRecorder;
  private readonly format: { mime: string; extension: string };
  private readonly parts: Blob[] = [];
  private readonly stopped: Promise<void>;
  private failure: unknown = null;

  constructor(private source: HTMLCanvasElement, sound: MediaStream | null, side = CLIP.side) {
    const format = clipFormat();
    if (!format) throw new Error('This browser cannot record video');
    this.format = format;
    const size = clipSize(source.clientWidth || source.width, source.clientHeight || source.height, side);
    this.width = this.canvas.width = size.width; this.height = this.canvas.height = size.height;
    this.context = this.canvas.getContext('2d', { alpha: false })!;
    const stream = this.canvas.captureStream(CLIP.fps);
    for (const track of sound?.getAudioTracks() ?? []) stream.addTrack(track);
    this.recorder = new MediaRecorder(stream, { mimeType: format.mime, videoBitsPerSecond: CLIP.bits });
    this.recorder.ondataavailable = (event) => { if (event.data.size) this.parts.push(event.data); };
    this.stopped = new Promise((done) => {
      this.recorder.onstop = () => { this.canvas.width = this.canvas.height = 0; for (const track of stream.getVideoTracks()) track.stop(); done(); };
      this.recorder.onerror = (event) => { this.failure = (event as Event & { error?: unknown }).error ?? new Error('Recording failed'); };
    });
  }

  /** Copies the frame the game just drew (call right after rendering it); the first one starts the recording. */
  draw(tricks: string, combo: string) {
    const c = this.context, w = this.width, h = this.height, unit = Math.min(w, h) / 20;
    const fit = Math.max(w / this.source.width, h / this.source.height), sw = w / fit, sh = h / fit;
    c.drawImage(this.source, (this.source.width - sw) / 2, (this.source.height - sh) / 2, sw, sh, 0, 0, w, h);
    c.shadowColor = '#000c'; c.shadowBlur = unit * 0.3; c.shadowOffsetY = unit * 0.08;
    c.textBaseline = 'alphabetic'; c.textAlign = 'left';
    c.fillStyle = '#f4dfae'; c.font = `700 ${unit * 0.95}px Georgia, serif`; c.fillText('Skate Scape', unit, unit * 1.7);
    c.fillStyle = '#ffffffd9'; c.font = `500 ${unit * 0.52}px system-ui, sans-serif`; c.fillText('Unofficial fan game · alisoglu.com/skate-scape', unit, unit * 2.5);
    if (combo) {
      c.textAlign = 'center'; c.fillStyle = '#f3ead2'; c.font = `italic 600 ${unit * 0.8}px Georgia, serif`; c.fillText(tricks, w / 2, h - unit * 2.4, w - unit * 2);
      c.fillStyle = '#ffd76a'; c.font = `700 ${unit * 1.4}px Georgia, serif`; c.fillText(combo, w / 2, h - unit * 0.9, w - unit * 2);
    }
    c.shadowColor = 'transparent';
    if (this.recorder.state === 'inactive' && !this.parts.length) this.recorder.start(1000);
  }

  async finish(): Promise<Clip> {
    if (this.recorder.state !== 'inactive') this.recorder.stop();
    await this.stopped;
    if (this.failure || !this.parts.length) throw this.failure ?? new Error('The browser recorded nothing');
    const now = new Date(), two = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
    return { blob: new Blob(this.parts, { type: this.format.mime.split(';')[0] }), name: `skate-scape-${stamp}.${this.format.extension}` };
  }
  cancel() { if (this.recorder.state !== 'inactive') this.recorder.stop(); this.parts.length = 0; }
}
