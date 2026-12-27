import type { WebGLRenderer } from 'three';

export interface FrameTimings { physics: number; animation: number; render: number; total: number }
/** Backing pixels per CSS pixel to try on phones, sharpest first, and the frame time (ms) that calls for the next one. */
export const RENDER_SCALES = [1.5, 1.25, 1, 0.8], SLOW_FRAME = 25;
/**
 * Picks a phone's drawing resolution: starts sharp and steps down when the typical frame of the last few seconds was
 * slow. It never steps back up, so the picture doesn't pump between two sizes.
 */
export class RenderScaler {
  private readonly scales: number[]; private index = 0; private frames: number[] = [];
  constructor(private apply: (scale: number) => void, deviceRatio: number) {
    this.scales = [...new Set(RENDER_SCALES.map((scale) => Math.min(scale, Math.max(deviceRatio, 1))))];
    apply(this.scale);
  }
  get scale() { return this.scales[this.index]; }
  /** One frame's time while playing. The median over 120 frames shrugs off hitches from streaming the map. */
  sample(ms: number) {
    if (this.index === this.scales.length - 1 || ms <= 0) return;
    this.frames.push(ms);
    if (this.frames.length < 120) return;
    const median = this.frames.sort((a, b) => a - b)[60]; this.frames = [];
    if (median > SLOW_FRAME) { this.index++; this.apply(this.scale); }
  }
}

/** Opt-in local diagnostics. Measures real frame intervals, including GPU/browser stalls. */
export class PerformanceMonitor {
  private node: HTMLPreElement | null = null;
  private intervals: number[] = [];
  private timings: FrameTimings[] = [];
  private previous = 0;
  private lastReport = 0;
  private gpuName = '';
  private measuring=false;
  // (randomUUID needs https; a phone trying the dev server over Wi-Fi has plain http)
  private clientId=crypto.randomUUID?.()??Math.random().toString(36).slice(2);
  private browserName=navigator.userAgent;
  constructor(private renderer: WebGLRenderer) {
    const visible=new URLSearchParams(location.search).has('perf');
    this.measuring=visible||import.meta.env.DEV;
    if(!this.measuring)return;
    if(visible) {
      this.node = document.createElement('pre'); this.node.id = 'performance'; this.node.dataset.testid = 'performance';
      this.node.style.cssText = 'position:fixed;left:8px;bottom:64px;background:#101b19eb;color:#d9f4d7;padding:10px;font:11px/1.4 monospace;pointer-events:none;z-index:10;max-width:48vw';
      document.body.append(this.node);
    }
    const brave=(navigator as Navigator&{brave?:{isBrave():Promise<boolean>}}).brave;
    if(brave)void brave.isBrave().then(isBrave=>{if(isBrave)this.browserName='Brave';}).catch(()=>{});
    const gl = renderer.getContext(), debug = gl.getExtension('WEBGL_debug_renderer_info');
    this.gpuName = debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : 'unavailable';
  }
  get enabled() { return this.measuring; }
  sample(time: number, timings: FrameTimings, extras: Record<string, unknown> = {}) {
    if (!this.measuring) return;
    if (this.previous) this.intervals.push(time-this.previous);
    this.previous = time; this.timings.push(timings);
    if (time-this.lastReport < 2000 || this.intervals.length < 10) return;
    this.lastReport = time;
    const mean = (values: number[]) => values.reduce((a,b)=>a+b,0)/values.length;
    const frames = [...this.intervals].sort((a,b)=>a-b);
    const report = { fps: +((1000/mean(frames)).toFixed(1)), frameMs: +mean(frames).toFixed(2), p95Ms: +frames[Math.floor(frames.length*0.95)].toFixed(2),
      cpu: Object.fromEntries((['physics','animation','render','total'] as const).map(key=>[key,+mean(this.timings.map(t=>t[key])).toFixed(2)])),
      triangles: this.renderer.info.render.triangles, calls: this.renderer.info.render.calls,
      width: this.renderer.domElement.width, height: this.renderer.domElement.height, gpu: this.gpuName,visibility:document.visibilityState,focused:document.hasFocus(),browser:this.browserName,test:new URLSearchParams(location.search).has('test'), ...extras };
    if(this.node){this.node.textContent = JSON.stringify(report,null,2);this.node.dataset.report = JSON.stringify(report);}
    if(import.meta.env.DEV)void fetch('/__game_performance',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...report,clientId:this.clientId})}).catch(()=>{});
    this.intervals = []; this.timings = [];
  }
}
