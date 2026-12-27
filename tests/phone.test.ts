import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { readStick, STICK, touchHint, touchText } from '../src/game/touch.ts';
import { clipFormat, clipSize } from '../src/game/clip.ts';
import { RenderScaler, RENDER_SCALES } from '../src/game/performance.ts';
import { Replay } from '../src/game/replay.ts';
import { Fetcher, MissingBlocksError, RemoteCache, type CacheSource } from '../tools/cache/http-store.ts';

test('the stick: a dead zone in the middle, full steering at its edge, up pushes and down brakes', () => {
  assert.deepEqual(readStick(3, 3), { steer: 0, up: false, down: false, left: false, right: false });
  assert.equal(readStick(-STICK.radius * 2, 0).steer, 1); assert.equal(readStick(STICK.radius, 0).steer, -1);
  assert.ok(readStick(-20, 0).steer > 0 && readStick(-20, 0).steer < 0.5, 'steering is analog');
  const upLeft = readStick(-40, -40); assert.ok(upLeft.up && upLeft.left && !upLeft.down && !upLeft.right);
  assert.ok(readStick(0, STICK.radius).down);
});

test('hints name the on-screen buttons, and specials lose their Shift', () => {
  assert.deepEqual(touchHint([{ key: 'Space' }, ' ollie · ', { key: 'Shift' }, ' revert']), [{ key: 'Ollie' }, ' · ', { key: 'Revert' }, '']);
  assert.deepEqual(touchHint([{ key: 'E' }, ' shove-it · ', { key: 'A' }, ' / ']), [{ key: 'Shove' }, ' · ', { key: '◀' }, ' / ']);
  assert.deepEqual(touchHint(['Special ready: ', { key: 'Shift' }, '+', { key: 'Q' }, ' Godsword grind']), ['Special ready: ', { key: 'Flip' }, ' Godsword grind']);
  assert.equal(touchText('Space again in the air'), 'Ollie again in the air');
});

test('videos: MP4 first, WebM where that is all there is, nothing without a recorder; sizes fit phone encoders', () => {
  assert.equal(clipFormat(() => true)?.extension, 'mp4');
  assert.equal(clipFormat((type) => type.startsWith('video/webm'))?.extension, 'webm');
  assert.equal(clipFormat(() => false), null); assert.equal(clipFormat(null), null);
  for (const [w, h] of [[844, 390], [390, 844], [1920, 1080], [1024, 768]]) {
    const size = clipSize(w, h);
    assert.equal(Math.max(size.width, size.height), 1280); assert.ok(size.width % 16 === 0 && size.height % 16 === 0);
    assert.ok(Math.abs(size.width / size.height / (w / h) - 1) < 0.03, 'keeps the screen shape');
  }
});

test('the drawing resolution steps down while frames are slow, ignores single hitches and stops at the lowest', () => {
  const applied: number[] = [], scaler = new RenderScaler((scale) => applied.push(scale), 3), run = (ms: number) => { for (let i = 0; i < 120; i++) scaler.sample(i % 10 ? ms : 200); };
  run(16); assert.deepEqual(applied, [1.5]);
  run(40); assert.deepEqual(applied, [1.5, 1.25]);
  for (let i = 0; i < 6; i++) run(40);
  assert.deepEqual(applied, RENDER_SCALES);
  assert.equal(new RenderScaler(() => {}, 1).scale, 1, 'never sharper than the screen');
});

test('a replay gives back each trick\'s sound once, and none while scrubbing', () => {
  const replay = new Replay(), object = new THREE.Object3D();
  const frame = { player: object, board: object, deck: [0, 0, 0] as [number, number, number], boardVisible: true, pose: null, sequence: null, sequenceTime: 0, tricks: '', combo: '', heading: 0, speed: 0, sound: { grounded: true, grinding: null, bailTime: 0, speed: 0, powerslide: 0, verticalSpeed: 0 } };
  for (let i = 0; i < 90; i++) { if (i === 40) replay.note({ type: 'trick', score: 100, names: ['Ollie'], combo: 1 }); replay.record(1 / 30, frame); }
  assert.ok(replay.begin()); let heard = 0;
  for (let i = 0; i < 80; i++) { replay.advance(1 / 30); heard += replay.passed.length; }
  assert.equal(heard, 1);
  replay.restart(); replay.advance(0, 2.5); assert.equal(replay.passed.length, 0);
  replay.seek(0.5); assert.ok(Math.abs(replay.cursor - replay.start - replay.length / 2) < 1e-6);
});

const source: CacheSource = { id: 'test', cacheFile: (name) => `test://${name}`, xteas: '', itemConfigs: '' };
async function blocks() {
  const data = Uint8Array.from({ length: 1000 }, (_, i) => i % 251), ranges: string[] = [], kept = new Map<string, Uint8Array>();
  const fetch = (async (url: string, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('Range')?.match(/bytes=(\d+)-(\d+)/);
    if (!range) return new Response(new Uint8Array(0));
    ranges.push(`${range[1]}-${range[2]}`); return new Response(data.slice(Number(range[1]), Number(range[2]) + 1), { status: 206 });
  }) as typeof globalThis.fetch;
  const cache = { get: async (keys: string[]) => keys.map((k) => kept.get(k)), put: async (entries: [string, Uint8Array][]) => { for (const [k, v] of entries) kept.set(k, v); } };
  const open = () => RemoteCache.open(source, new Fetcher({ fetch, cache }), [], 100);
  return { data, ranges, open };
}

test('neighbouring blocks share one request, and each is kept on its own', async () => {
  const { data, ranges, open } = await blocks(), remote = await open();
  await Promise.all([remote.load([4, 2, 3, 8]), remote.load([3, 9])]);
  assert.deepEqual(ranges.sort(), ['200-499', '800-899', '900-999']);
  assert.deepEqual(remote.blocks.get(3), data.slice(300, 400));
  const again = await open(); ranges.length = 0; await again.load([3, 4, 5]);
  assert.deepEqual(ranges, ['500-599'], 'only the block that was not kept');
});

test('a build that swallows a missing block runs again once it is there', async () => {
  const { open } = await blocks(), remote = await open(), miss = remote as unknown as { missed: Set<number> };
  const read = (b: number) => { if (!remote.blocks.has(b)) { miss.missed.add(b); throw new MissingBlocksError([b]); } return b; };
  const found = await remote.whileLoading(() => [1, 5].filter((b) => { try { read(b); return true; } catch { return false; } }));
  assert.deepEqual(found, [1, 5]);
  await assert.rejects(remote.whileLoading(() => { throw new Error('a real failure'); }), /a real failure/);
});
