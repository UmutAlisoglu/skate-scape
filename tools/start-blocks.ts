// Lists the 64 KB blocks of the pinned 2009scape cache a phone needs before the start menu (the streets at the spawn,
// the player, the NPCs and their textures) and writes src/world/remote/start-blocks.ts, so a first visit downloads just
// those in a few dozen parallel requests. Run it again when GITLAB_REF, the spawn, the wardrobe or the NPC list changes.
// A stale list only costs extra requests: the builds fetch whatever is missing.
// Usage: npx tsx tools/start-blocks.ts [path to main_file_cache.dat2, else read from GitLab]
import { readFileSync, writeFileSync } from 'node:fs';
import { Defs } from './cache/defs.ts';
import { Fetcher, GroupStore, LITE_BLOCK, RemoteCache, gitlabSource } from './cache/http-store.ts';
import { buildNpcs, buildPlayer, partTextures, type ItemConfig } from './player/build.ts';
import { encodePngWith } from './png-core.ts';
import { TextureGenerator } from './texgen/texture.ts';
import { AREAS, AreaExport } from './world/area-export.ts';
import { BROWSER_ARCHIVES, prefetchArea } from './world/area-prefetch.ts';
import { LocBuilder } from './world/mesh.ts';
import { parseXteas } from './world/remote-build.ts';

/** gaps of up to this many blocks are downloaded too: cheaper than another request */
const BRIDGE = 1;
const FIXED_TEXTURES = [72, 160, 301]; // as in remote-world.ts

const local = process.argv[2] ? readFileSync(process.argv[2]) : null, source = gitlabSource(), quiet = { log() {}, warn() {} };
const fetcher = new Fetcher({
  concurrency: 8,
  fetch: (async (url: string, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('Range')?.match(/bytes=(\d+)-(\d+)/);
    return local && range ? new Response(new Uint8Array(local.subarray(Number(range[1]), Number(range[2]) + 1)), { status: 206 }) : fetch(url, init);
  }) as typeof fetch,
});
const remote = await RemoteCache.open(source, fetcher, BROWSER_ARCHIVES, LITE_BLOCK);
const store = new GroupStore({ raws: (r) => remote.raws(r), rawSync: (a, g) => remote.raw(a, g) });
const area = AREAS.gielinor, xteas = parseXteas(await fetcher.get(source.xteas)), configs = JSON.parse(new TextDecoder().decode(await fetcher.get(source.itemConfigs))) as ItemConfig[];

// the regions within 8 tiles of the spawn, as main.ts waits for
const x = area.spawn[0] + 0.5 - area.regionX * 64, y = area.spawn[1] + 0.5 - area.regionY * 64, regions: [number, number][] = [], textures = new Set(FIXED_TEXTURES);
for (let by = Math.floor((y - 8) / 64); by <= Math.floor((y + 8) / 64); by++) for (let bx = Math.floor((x - 8) / 64); bx <= Math.floor((x + 8) / 64); bx++) regions.push([bx, by]);
await prefetchArea(store, area, xteas, undefined, 1, regions);
for (const [bx, by] of regions) {
  const { result } = await remote.whileLoading(() => {
    const defs = new Defs(store), files = new Map<string, Uint8Array>();
    return new AreaExport({ name: 'gielinor', area, cache: store, defs, builder: new LocBuilder(store, defs), xteas, treeDensity: 0.35, block: 1, encodePng: encodePngWith, ...quiet,
      files: { write: (path, data) => files.set(path, typeof data === 'string' ? new TextEncoder().encode(data) : data), read: (path) => files.get(path)! } }).exportBlock(bx, by);
  });
  for (const id of result.textures) textures.add(id);
}
const { wardrobe } = await remote.whileLoading(() => buildPlayer(store, configs, quiet)), npcs = await remote.whileLoading(() => buildNpcs(store, quiet));
for (const id of [...partTextures(JSON.stringify(wardrobe)), ...partTextures(JSON.stringify(npcs))]) textures.add(id);
await remote.whileLoading(() => {
  const generator = new TextureGenerator(128, (id) => store.file(9, id), (id) => store.file(8, id));
  for (const id of textures) try { generator.render(id); } catch { /* the client couldn't draw it either */ }
});

const runs: [number, number][] = [];
for (const block of [...remote.blocks.keys()].sort((a, b) => a - b)) {
  const run = runs[runs.length - 1];
  if (run && block - (run[0] + run[1]) <= BRIDGE) run[1] = block + 1 - run[0]; else runs.push([block, 1]);
}
const total = runs.reduce((n, [, count]) => n + count, 0);
writeFileSync(new URL('../src/world/remote/start-blocks.ts', import.meta.url), `// Written by tools/start-blocks.ts for the pinned cache commit: [first block, count] in LITE_BLOCK blocks of\n// main_file_cache.dat2 that the start menu needs.\nexport const START_BLOCKS: readonly (readonly [number, number])[] = ${JSON.stringify(runs)};\n`);
console.log(`${remote.blocks.size} blocks needed; ${total} in ${runs.length} runs: ${((total * LITE_BLOCK) / 1e6).toFixed(1)} MB. Items ${wardrobe.items.length}, NPCs ${Object.keys(npcs.npcs).length}, textures ${textures.size}`);
