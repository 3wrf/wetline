/**
 * Turns the downloaded Poly Haven scans (assets-src) into what the game ships:
 * WebP colour, normal and roughness maps, and the upper part of each HDR sky.
 *   node scripts/buildTextures.mjs
 */
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';

const run = promisify(execFile), out = 'client/public/textures';
mkdirSync(out, { recursive: true });
const SETS = { asphalt: 'asphalt_04', cracked: 'asphalt_02', concrete: 'concrete_wall_008', brick: 'brick_wall_006', forest: 'forrest_ground_01', grass: 'leafy_grass', gravel: 'grass_path_2', rock: 'rock_face_03', mossrock: 'aerial_rocks_02', pinebark: 'pine_bark', bark: 'bark_brown_02', snow: 'snow_02', snowfield: 'snow_field_aerial', icyroad: 'asphalt_snow', leaves: 'forest_leaves_03' };
const MAPS = { color: [1024, 78], normal: [1024, 80], rough: [512, 70] };

await Promise.all(Object.entries(SETS).map(async ([name, src]) => {
  for (const [map, [size, q]] of Object.entries(MAPS)) await run('ffmpeg', ['-v', 'error', '-y', '-i', `assets-src/textures/${src}_${map}.jpg`, '-vf', `scale=${size}:${size}:flags=lanczos`, '-c:v', 'libwebp', '-quality', String(q), '-compression_level', '6', `${out}/${name}_${map}.webp`]);
}));

/** Keep the sky and a sliver of horizon: the ground is ours. Rows are copied exactly, so nothing is re-encoded. */
for (const [name, src] of Object.entries({ dusk: 'belfast_sunset_puresky', twilight: 'kloppenheim_06_puresky', noon: 'qwantani_noon_puresky', sunset: 'qwantani_sunset_puresky', night: 'qwantani_night_puresky' })) {
  const b = readFileSync(`assets-src/skies/${src}.hdr`);
  let p = 0;
  const line = () => { const e = b.indexOf(10, p), s = b.toString('latin1', p, e); p = e + 1; return s; };
  while (line() !== '');
  const head = p, [, h, , w] = line().split(' ').map(Number), keep = Math.round(h * 0.53), start = p;
  for (let y = 0; y < keep; y++) {
    p += 4;
    for (let c = 0; c < 4; c++) for (let x = 0; x < w;) { const n = b[p++]; if (n > 128) { p++; x += n - 128; } else { p += n; x += n; } }
  }
  writeFileSync(`${out}/sky_${name}.hdr`, Buffer.concat([b.subarray(0, head), Buffer.from(`-Y ${keep} +X ${w}\n`), b.subarray(start, p)]));
  console.log(name, keep, (statSync(`${out}/sky_${name}.hdr`).size / 1e6).toFixed(2), 'MB');
}
