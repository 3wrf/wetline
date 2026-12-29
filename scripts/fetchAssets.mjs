/** Downloads the CC0 source recordings and scans into assets-src/. Skips anything not marked CC0. */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
const root = new URL('../assets-src/', import.meta.url), H = { 'user-agent': 'Mozilla/5.0' };
const SOUNDS = [183654, 496171, 213665, 505321, 127980, 127981, 651534, 484191, 273334, 339703, 438069, 712593, 181187, 761685, 659544, 797835, 141266, 141459, 71736, 71737, 71738, 71739, 71740, 76804, 76805, 76806, 237375, 332056, 151624, 426021, 251662,
  // Nature
  370360, 500646, 143568, 369589, 776095, 378048, 701135, 668709, 460249, 824111, 723570, 608269, 717552, 469009, 844605, 522299,
  // More engines
  113214, 584115, 669623, 185151, 40168, 874840, 472610, 200973, 181460];
const TEX = ['asphalt_02', 'aerial_asphalt_01', 'asphalt_04', 'concrete_wall_008', 'forrest_ground_01', 'leafy_grass', 'aerial_rocks_02', 'rock_face_03', 'pine_bark', 'bark_brown_02', 'brick_wall_006', 'grass_path_2', 'brown_mud_leaves_01', 'snow_02', 'snow_field_aerial', 'asphalt_snow', 'forest_leaves_03', 'leaves_forest_ground', 'concrete_moss'];
const SKIES = ['dikhololo_night', 'belfast_sunset_puresky', 'kloppenheim_06_puresky', 'snow_field_puresky', 'qwantani_noon_puresky', 'qwantani_sunset_puresky', 'qwantani_night_puresky', 'kloofendal_misty_morning_puresky', 'kloofendal_overcast_puresky'];
/** Calm tracks by HoliznaCC0: album, page name. */
const MUSIC = [['winter-lofi', 'snow-drift'], ['winter-lofi', 'fire-place'], ['winter-lofi', 'winter-blues'], ['winter-lofi', '2-hour-delay-1'], ['spring-at-last-lofi-tape', 'spring-at-last'], ['spring-at-last-lofi-tape', 'april-showers'], ['spring-at-last-lofi-tape', 'sense-of-purpose'], ['only-in-the-milky-way-part-1', 'dreams-3'], ['only-in-the-milky-way-part-1', 'old-age'], ['only-in-the-milky-way-part-1', 'deja-vu']];
const CAR = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/CarConcept/glTF-Binary/CarConcept.glb';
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
  ...MUSIC.map(([album, t]) => async () => {
    const page = await get(`https://freemusicarchive.org/music/holiznacc0/${album}/${t}/`);
    if (!(await page.text()).includes('publicdomain/zero')) return console.log('SKIP not CC0', t);
    await save(`https://freemusicarchive.org/track/${t}/stream/`, `music/${t}.mp3`);
  }),
  () => save(CAR, 'cars/CarConcept.glb'),
];
const credits = [];
await Promise.all(Array.from({ length: 6 }, async () => { for (let j; (j = jobs.shift()); ) try { const c = await j(); if (c?.id) credits.push(c); } catch (e) { console.log('FAIL', e.message); } }));
credits.sort((a, b) => a.id - b.id);
writeFileSync(new URL('CREDITS.md', root), `# Sources\n\nEverything is CC0 (public domain) except the car model, which is CC BY 4.0.\n\nMusic by HoliznaCC0 (CC0): https://freemusicarchive.org/music/holiznacc0/\n\nThe Meridian C is adapted from "Car Concept" by Eric Chadwick, Darmstadt Graphics Group GmbH, 2024, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), itself based on a public domain model by Unity Fan. Changed: logos removed, parts regrouped, recoloured. https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept\n\nSkies and surface scans: https://polyhaven.com (${[...TEX, ...SKIES].join(', ')})\n\nRecordings from https://freesound.org:\n\n${credits.map((c) => `- ${c.title}: ${c.page}`).join('\n')}\n`);
