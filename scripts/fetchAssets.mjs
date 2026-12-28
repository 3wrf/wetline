/** Downloads the CC0 source recordings and scans into assets-src/. Skips anything not marked CC0. */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
const root = new URL('../assets-src/', import.meta.url), H = { 'user-agent': 'Mozilla/5.0' };
const SOUNDS = [183654, 496171, 213665, 505321, 127980, 127981, 651534, 484191, 273334, 339703, 438069, 712593, 181187, 761685, 659544, 797835, 141266, 141459, 71736, 71737, 71738, 71739, 71740, 76804, 76805, 76806, 237375, 332056, 151624, 426021, 251662];
const TEX = ['asphalt_02', 'aerial_asphalt_01', 'asphalt_04', 'concrete_wall_008', 'forrest_ground_01', 'leafy_grass', 'aerial_rocks_02', 'rock_face_03', 'pine_bark', 'bark_brown_02', 'brick_wall_006', 'grass_path_2', 'brown_mud_leaves_01'];
const SKIES = ['dikhololo_night', 'belfast_sunset_puresky', 'kloppenheim_06_puresky'];
const get = async (u) => { const r = await fetch(u, { headers: H }); if (!r.ok) throw new Error(`${r.status} ${u}`); return r; };
const save = async (u, f) => { const p = new URL(f, root); if (!existsSync(p)) { mkdirSync(new URL('.', p), { recursive: true }); writeFileSync(p, Buffer.from(await (await get(u)).arrayBuffer())); } };
const jobs = [
  ...SOUNDS.map((id) => async () => {
    const page = await get(`https://freesound.org/s/${id}/`), h = await page.text();
    if (!h.includes('publicdomain/zero') ) return console.log('SKIP not CC0', id);
    const mp3 = h.match(new RegExp(`https://cdn\\.freesound\\.org/previews/\\d+/${id}_\\d+-[lh]q\\.mp3`))[0].replace('-lq', '-hq');
    await save(mp3, `sounds/${id}.mp3`);
    return { id, page: page.url, title: h.match(/<title>([^<]*)/)[1].replace('Freesound - ', '') };
  }),
  ...TEX.map((t) => async () => {
    const j = await (await get(`https://api.polyhaven.com/files/${t}`)).json();
    for (const [k, n] of [['Diffuse', 'color'], ['nor_gl', 'normal'], ['Rough', 'rough']]) await save(j[k]['1k'].jpg.url, `textures/${t}_${n}.jpg`);
  }),
  ...SKIES.map((t) => async () => { const j = await (await get(`https://api.polyhaven.com/files/${t}`)).json(); await save(j.hdri['2k'].hdr.url, `skies/${t}.hdr`); }),
];
const credits = [];
await Promise.all(Array.from({ length: 6 }, async () => { for (let j; (j = jobs.shift()); ) try { const c = await j(); if (c?.id) credits.push(c); } catch (e) { console.log('FAIL', e.message); } }));
credits.sort((a, b) => a.id - b.id);
writeFileSync(new URL('CREDITS.md', root), `# Sources\n\nAll CC0 (public domain).\n\nSkies and surface scans: https://polyhaven.com (${[...TEX, ...SKIES].join(', ')})\n\nRecordings from https://freesound.org:\n\n${credits.map((c) => `- ${c.title}: ${c.page}`).join('\n')}\n`);
