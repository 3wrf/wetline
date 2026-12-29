import { clamp } from '../math.ts';
import { getCar, isPaint, PAINTS, type CarSpec } from './cars.ts';

/**
 * Everything a driver can change about a car. One table describes every option: the garage draws
 * itself from it, the server checks builds against it, and the car is built from it. All of it is free
 * and open to everyone.
 */
export type Group = 'paint' | 'graphics' | 'plate' | 'body' | 'wheels' | 'stance' | 'lights' | 'cabin' | 'drive';
interface Base { group: Group; label: string; /** Only shown while another option makes it matter. */ when?: (b: Readonly<Record<string, unknown>>) => boolean }
export type Field = Base & (
  | { kind: 'choice'; options: Readonly<Record<string, string>> }
  | { kind: 'color' }
  | { kind: 'range'; ends: readonly [string, string] }
  | { kind: 'text'; max: number; allow: RegExp }
  | { kind: 'flag' }
);
const choice = <const O extends Readonly<Record<string, string>>>(group: Group, label: string, options: O, when?: Base['when']) => ({ kind: 'choice', group, label, options, when }) as const;
const color = (group: Group, label: string, when?: Base['when']) => ({ kind: 'color', group, label, when }) as const;
const range = (group: Group, label: string, low: string, high: string, when?: Base['when']) => ({ kind: 'range', group, label, ends: [low, high], when }) as const;
const flag = (group: Group, label: string, when?: Base['when']) => ({ kind: 'flag', group, label, when }) as const;
const text = (group: Group, label: string, max: number, allow: RegExp, when?: Base['when']) => ({ kind: 'text', group, label, max, allow, when }) as const;

const PANEL = { body: 'Body colour', accent: 'Accent colour', black: 'Gloss black', carbon: 'Carbon' } as const;
export const FIELDS = {
  paint: color('paint', 'Body colour'),
  finish: choice('paint', 'Finish', { gloss: 'Gloss', metallic: 'Metallic', pearl: 'Pearl', candy: 'Candy', satin: 'Satin', matte: 'Matte', brushed: 'Brushed metal', chrome: 'Chrome' }),
  flip: color('paint', 'Pearl colour', (b) => b.finish === 'pearl'),
  accent: color('paint', 'Accent colour'),
  roof: choice('paint', 'Roof', PANEL),
  hood: choice('paint', 'Bonnet', PANEL),
  mirrors: choice('paint', 'Mirrors', PANEL),
  parts: choice('paint', 'Added parts', { carbon: 'Carbon', black: 'Satin black', body: 'Body colour', accent: 'Accent colour' }),

  livery: choice('graphics', 'Design', { none: 'None', twin: 'Twin stripes', offset: 'Offset stripe', sill: 'Side stripe', split: 'Split tail', twotone: 'Two tone', fade: 'Fade', shards: 'Shards', waves: 'Waves', hex: 'Hex fade', camo: 'Camouflage', checker: 'Checker' }),
  liveryColor: color('graphics', 'Design colour', (b) => b.livery !== 'none'),
  liverySize: range('graphics', 'Design size', 'Small', 'Large', (b) => b.livery !== 'none'),
  numberStyle: choice('graphics', 'Race number', { none: 'None', disc: 'Disc', square: 'Square', plain: 'Plain' }),
  number: text('graphics', 'Number', 3, /[^0-9]/g, (b) => b.numberStyle !== 'none'),
  sponsors: flag('graphics', 'Sponsor logos'),
  banner: text('graphics', 'Windscreen banner', 14, /[^A-Za-z0-9 .&'-]/g),

  plate: text('plate', 'Plate text', 8, /[^\p{L}\p{N} -]/gu),
  plateShape: choice('plate', 'Shape', { long: 'Long', slim: 'Slim', short: 'Short', tall: 'Tall', none: 'No plate' }),
  plateStyle: choice('plate', 'Style', { white: 'White', black: 'Black', yellow: 'Yellow', steel: 'Steel', carbon: 'Carbon', body: 'Body colour', accent: 'Accent colour' }, (b) => b.plateShape !== 'none'),
  plateInk: color('plate', 'Lettering', (b) => b.plateShape !== 'none'),
  plateMark: choice('plate', 'Emblem', { band: 'Blue band', bar: 'Colour bar', stripes: 'Race stripes', peak: 'Mountain', bolt: 'Bolt', none: 'None' }, (b) => b.plateShape !== 'none'),
  plateFrame: color('plate', 'Frame', (b) => b.plateShape !== 'none'),

  front: choice('body', 'Front', { clean: 'Clean', lip: 'Lip', splitter: 'Splitter', race: 'Splitter and canards' }),
  skirts: choice('body', 'Side skirts', { clean: 'Clean', blade: 'Blades', race: 'Blades and fins' }),
  rear: choice('body', 'Rear', { clean: 'Clean', diffuser: 'Diffuser', race: 'Race diffuser' }),
  wing: choice('body', 'Rear wing', { none: 'None', lip: 'Lip', duck: 'Ducktail', street: 'Street wing', gt: 'Tall GT wing', twin: 'Twin-plane wing' }),
  bonnet: choice('body', 'Bonnet part', { none: 'None', scoop: 'Scoop', louvres: 'Louvres', bulge: 'Power bulge' }),
  arches: choice('body', 'Wheel arches', { stock: 'Standard', bolted: 'Bolted flares' }),
  top: choice('body', 'On the roof', { none: 'None', scoop: 'Air scoop', rack: 'Roof rack', box: 'Rack and ski box', lights: 'Light bar' }),
  exhaust: choice('body', 'Exhaust', { none: 'Hidden', twin: 'Two pipes', quad: 'Four pipes', centre: 'Centre pair', cannon: 'One big pipe', side: 'Side exit' }),

  rim: choice('wheels', 'Wheel design', { twin: 'Twin five', y: 'Y spoke', five: 'Five spoke', mesh: 'Mesh', turbine: 'Turbine', rally: 'Eight spoke', forged: 'Forged', monoblock: 'Monoblock', dish: 'Deep dish' }),
  rimSize: range('wheels', 'Wheel size', 'Tall tyre', 'Thin tyre'),
  rimColor: color('wheels', 'Wheel colour'),
  lipColor: color('wheels', 'Outer lip'),
  rimFinish: choice('wheels', 'Wheel finish', { gloss: 'Gloss', satin: 'Satin', polished: 'Polished', matte: 'Matte' }),
  caliper: color('wheels', 'Brake calipers'),
  nuts: color('wheels', 'Wheel nuts'),
  tyreMark: choice('wheels', 'Tyre marking', { none: 'None', arcs: 'Two arcs', ring: 'Full ring', letters: 'Lettering' }),
  tyreColor: color('wheels', 'Marking colour', (b) => b.tyreMark !== 'none'),

  height: range('stance', 'Ride height', 'Low', 'High'),
  camber: range('stance', 'Wheel tilt', 'Upright', 'Tilted'),
  offset: range('stance', 'Wheel position', 'Tucked in', 'Pushed out'),
  rake: range('stance', 'Body lean', 'Nose up', 'Nose down'),

  headColor: color('lights', 'Headlights'),
  tailTint: range('lights', 'Smoked lamps', 'Clear', 'Dark'),
  glow: choice('lights', 'Light under the car', { off: 'Off', steady: 'Steady', breathe: 'Slow pulse', cycle: 'Colour cycle' }),
  glowColor: color('lights', 'Glow colour', (b) => b.glow !== 'off' && b.glow !== 'cycle'),
  trail: color('lights', 'Boost flame'),
  tint: range('lights', 'Window tint', 'Clear', 'Dark'),
  tintColor: color('lights', 'Window colour'),

  seats: color('cabin', 'Seats'),
  belts: color('cabin', 'Belts'),
  dash: color('cabin', 'Dashboard'),
  cage: flag('cabin', 'Roll cage'),
  cageColor: color('cabin', 'Cage colour', (b) => b.cage === true),
  helmet: color('cabin', 'Helmet'),
  suit: color('cabin', 'Race suit'),

  gearing: range('drive', 'Gears', 'Quick start', 'High top speed'),
  aero: range('drive', 'Downforce', 'Slippery', 'Planted'),
  springs: range('drive', 'Springs', 'Soft', 'Firm'),
  steering: range('drive', 'Steering', 'Calm', 'Quick'),
  drift: range('drive', 'Tail', 'Stays put', 'Slides out'),
} satisfies Record<string, Field>;

type Fields = typeof FIELDS;
type Value<F> = F extends { kind: 'choice'; options: infer O } ? keyof O & string : F extends { kind: 'range' } ? number : F extends { kind: 'flag' } ? boolean : string;
export type Build = { [K in keyof Fields]: Value<Fields[K]> };
export type BuildKey = keyof Build;
export const KEYS = Object.keys(FIELDS) as BuildKey[];
export const GROUPS: Readonly<Record<Group, string>> = { paint: 'Paint', graphics: 'Graphics', plate: 'Number plate', body: 'Body', wheels: 'Wheels', stance: 'Stance', lights: 'Lights', cabin: 'Cabin', drive: 'Handling' };

/** Ranges run from -1 to 1, with 0 as the car left the factory. */
const BASE: Build = {
  paint: '#8c1018', finish: 'metallic', flip: '#3a6cff', accent: '#e9e4d6', roof: 'body', hood: 'body', mirrors: 'body', parts: 'carbon',
  livery: 'none', liveryColor: '#e9e4d6', liverySize: 0, numberStyle: 'none', number: '7', sponsors: false, banner: '', plate: 'WETLINE', plateShape: 'long', plateStyle: 'white', plateInk: '#16181b', plateMark: 'band', plateFrame: '#0d0e10',
  front: 'lip', skirts: 'blade', rear: 'diffuser', wing: 'none', bonnet: 'none', arches: 'stock', top: 'none', exhaust: 'twin',
  rim: 'five', rimSize: 0, rimColor: '#8d9196', lipColor: '#b9bdc2', rimFinish: 'satin', caliper: '#c0241a', nuts: '#b9bcc0', tyreMark: 'none', tyreColor: '#e8c020',
  height: 0, camber: 0, offset: 0, rake: 0,
  headColor: '#fff6e6', tailTint: 0, glow: 'off', glowColor: '#3a8cff', trail: '#4d9dff', tint: 0, tintColor: '#101418',
  seats: '#2a2d31', belts: '#a02018', dash: '#15171a', cage: false, cageColor: '#6c7074', helmet: '#dcdad2', suit: '#23262b',
  gearing: 0, aero: 0, springs: 0, steering: 0, drift: 0,
};
const STOCK: Record<string, Partial<Build>> = {
  'vanta-gt': { wing: 'none', exhaust: 'quad', rim: 'twin', rimColor: '#8d9196', caliper: '#c9a21a', number: '7', seats: '#5a2a1c' },
  'kestrel-r': { finish: 'gloss', wing: 'lip', exhaust: 'centre', rim: 'five', rimColor: '#1b1d20', lipColor: '#1b1d20', caliper: '#c0241a', livery: 'sill', liveryColor: '#c0241a', number: '44', roof: 'black', mirrors: 'black' },
  'moraine-v8': { wing: 'lip', exhaust: 'quad', rim: 'five', rimColor: '#3a3d40', caliper: '#1d1f22', livery: 'twin', liveryColor: '#e9e4d6', number: '68', seats: '#7a4a2a' },
  'solace-e': { finish: 'pearl', flip: '#5fd0c8', wing: 'lip', exhaust: 'none', rim: 'turbine', rimColor: '#5d6266', caliper: '#2a6a8a', number: '19', seats: '#d8d2c6', roof: 'black' },
  'halcyon-s': { finish: 'candy', wing: 'lip', exhaust: 'centre', rim: 'y', rimColor: '#23262a', caliper: '#d8d8d2', number: '10', skirts: 'race', roof: 'carbon' },
  'sable-rs': { finish: 'satin', wing: 'street', exhaust: 'twin', rim: 'mesh', rimColor: '#a88a4a', caliper: '#1a4a8a', livery: 'offset', liveryColor: '#c8420f', number: '23', front: 'race', arches: 'bolted', numberStyle: 'disc', cage: true },
  'ironwood-x': { finish: 'gloss', wing: 'street', exhaust: 'twin', rim: 'rally', rimColor: '#e6e4dc', lipColor: '#e6e4dc', caliper: '#1d1f22', livery: 'split', liveryColor: '#20364f', number: '5', numberStyle: 'square', top: 'lights', arches: 'bolted', cage: true, sponsors: true, parts: 'black' },
  'zephyr-lm': { finish: 'gloss', wing: 'twin', exhaust: 'side', rim: 'y', rimColor: '#1b1d20', lipColor: '#c8420f', caliper: '#c8420f', livery: 'split', liveryColor: '#c8420f', number: '51', numberStyle: 'disc', front: 'race', skirts: 'race', rear: 'race', sponsors: true, cage: true, tyreMark: 'arcs' },
  'meridian-c': { finish: 'candy', accent: '#1a1c1f', wing: 'none', exhaust: 'centre', rim: 'forged', rimColor: '#c4c7ca', caliper: '#c9a21a', front: 'clean', skirts: 'clean', rear: 'clean', seats: '#7c1010', number: '9' },
  'larkspur-s6': { finish: 'pearl', flip: '#8a4fd0', accent: '#c9a45a', wing: 'duck', exhaust: 'side', rim: 'mesh', rimColor: '#b08d4c', lipColor: '#d9c48e', rimFinish: 'polished', caliper: '#1d1f22', front: 'splitter', number: '6', seats: '#8a5a34', roof: 'carbon', plateStyle: 'black', plateInk: '#d9c48e', plateMark: 'none' },
};
export const stockBuild = (car: string): Build => ({ ...BASE, paint: getCar(car).defaultColor, ...STOCK[car] });

/** Accept only known options and safe values, so a build from the network can be used as it is. */
export function cleanBuild(car: string, raw: unknown): Build {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, out = stockBuild(car) as Record<string, unknown>;
  for (const k of KEYS) {
    const f: Field = FIELDS[k], v = r[k];
    if (f.kind === 'choice') { if (typeof v === 'string' && Object.hasOwn(f.options, v)) out[k] = v; }
    else if (f.kind === 'color') { if (isPaint(v)) out[k] = v.toLowerCase(); }
    else if (f.kind === 'range') { if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.round(clamp(v, -1, 1) * 100) / 100; }
    else if (f.kind === 'flag') { if (typeof v === 'boolean') out[k] = v; }
    else if (typeof v === 'string') out[k] = v.replace(f.allow, '').slice(0, f.max);
  }
  return out as unknown as Build;
}

/** The car as it drives with this build. Every change gives something up for what it gains. */
export function tunedSpec(spec: CarSpec, b: Build): CarSpec {
  if (!b.gearing && !b.aero && !b.springs && !b.steering && !b.drift) return spec;
  return {
    ...spec,
    gears: spec.gears.map((g) => g * (1 - 0.1 * b.gearing)),
    drag: spec.drag * (1 + 0.1 * b.aero - 0.05 * b.gearing), downforce: spec.downforce * (1 + 0.35 * b.aero),
    grip: spec.grip * (1 - 0.015 * Math.max(0, b.springs) - 0.02 * Math.max(0, b.gearing)),
    feel: {
      turn: spec.feel.turn * (1 + 0.3 * b.steering), settle: spec.feel.settle * (1 + 0.2 * b.springs - 0.15 * b.drift),
      slide: spec.feel.slide * (1 + 0.6 * b.drift), soft: spec.feel.soft * (1 - 0.45 * b.springs),
    },
  };
}

const COLORS = [...PAINTS, '#d7c7a8', '#7f9aa6', '#3f5a4a', '#b0452a', '#1e2f52', '#8f8f8a'];
/** A believable random car, for computer drivers and the garage's surprise button. */
export function randomBuild(car: string, random: () => number): Build {
  const b = stockBuild(car), pick = <T,>(a: readonly T[]) => a[Math.floor(random() * a.length)]!, any = <K extends BuildKey>(k: K, chance: number) => { const f: Field = FIELDS[k]; if (f.kind === 'choice' && random() < chance) (b[k] as string) = pick(Object.keys(f.options)); };
  b.paint = pick(COLORS); b.accent = pick(COLORS); b.liveryColor = pick(COLORS); b.flip = pick(COLORS);
  if (b.liveryColor === b.paint) b.liveryColor = b.paint === '#e6e8ea' ? '#0b0c0e' : '#e6e8ea';
  b.finish = pick(['gloss', 'metallic', 'metallic', 'pearl', 'candy', 'satin', 'matte'] as const);
  any('livery', 0.6); any('roof', 0.5); any('hood', 0.2); any('mirrors', 0.4); any('front', 0.5); any('skirts', 0.4); any('rear', 0.4); any('wing', 0.4); any('rim', 0.6);
  b.rimColor = pick(['#8d9196', '#1b1d20', '#a88a4a', '#e6e4dc', '#3a3d40', '#5a4632', b.accent]); b.lipColor = random() < 0.5 ? b.rimColor : '#b9bdc2';
  b.caliper = pick(['#c0241a', '#c9a21a', '#1d1f22', '#1a4a8a', '#d8d8d2', b.accent]); b.rimSize = Math.round(random() * 60) / 100;
  b.numberStyle = pick(['none', 'disc', 'square', 'plain'] as const); b.number = String(1 + Math.floor(random() * 98)); b.sponsors = random() < 0.5;
  b.height = (0 - Math.round(random() * 50)) / 100; b.helmet = pick(COLORS); b.seats = pick(['#2a2d31', '#7a4a2a', '#5a2a1c', '#d8d2c6', '#1e2f52']);
  return b;
}
