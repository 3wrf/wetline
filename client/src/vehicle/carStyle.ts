import type { P2 } from './carSurface.ts';

/** Shape of each car's bodywork. Heights and lengths in metres; polygons in fractions of half width and face height. */
export interface CarStyle {
  /** Moves the body forward over the wheels. */
  shift: number;
  /** Centreline height at: nose, front axle, cowl, rear glass base, tail. */
  hood: readonly [number, number, number, number, number];
  /** Wing and shoulder height at: nose, front axle, behind front wheel, door, rear axle, tail. */
  crown: readonly [number, number, number, number, number, number];
  /** Half width at nose, waist and tail, relative to the axles. */
  plan: readonly [number, number, number];
  /** Corner depth and squareness, seen from above. */
  nose: P2; tail: P2;
  archGap: number;
  flare: P2; flareSpan: number;
  /** Height of the character line, and how deeply the door is hollowed beneath it. */
  line: number; scallop: number;
  rake: number; dome: number; duck: number;
  /** How far the rear bumper is cut away underneath. */
  kick: number;
  tumble: number; pinch: number; screenBow: number;
  /** 0 straight rear screen .. 1 long arched roof. */
  fastback: number;
  lamp: readonly P2[]; projectors: readonly P2[]; drl: readonly (readonly P2[])[];
  grille: readonly P2[]; intake: readonly P2[] | null;
  tailLamp: readonly P2[]; tailStyle: 'blade' | 'blocks' | 'bar' | 'rings';
  hoodVents: readonly (readonly P2[])[];
  /** Behind the front wheel, and ahead of the rear one. */
  sideVent: boolean; sideScoop: boolean;
  exhaust: 'corner2' | 'corner4' | 'centre' | 'side' | 'none';
  spokes: 'twin' | 'y' | 'five' | 'mesh' | 'turbine' | 'rally';
  rimColor: string; caliper: string;
  stripes: 'none' | 'twin' | 'offset' | 'sill' | 'split';
  stripeColor: string;
  number: string; sponsor: number;
}

const base = {
  shift: 0.02, archGap: 0.05, flareSpan: 1.42, line: 0.66, scallop: 0.03, dome: 0.018, duck: 0, kick: 0.14, tumble: 0.8, pinch: 0.12, screenBow: 0.16, fastback: 0.62, projectors: [], hoodVents: [], sideVent: true, sideScoop: false,
} satisfies Partial<CarStyle>;
const wideGrille: P2[] = [[-0.2, 0.14], [0.4, 0.14], [0.52, 0.38], [0.45, 0.56], [-0.2, 0.56]], corner: P2[] = [[0.62, 0.12], [0.84, 0.17], [0.88, 0.44], [0.66, 0.4]];
const vents: P2[][] = [[[0.2, 0.2], [0.33, 0.24], [0.33, 0.38], [0.2, 0.34]]];

export const STYLES: Record<string, CarStyle> = {
  'vanta-gt': {
    ...base, hood: [0.66, 0.83, 0.94, 0.98, 0.95], crown: [0.65, 0.86, 0.88, 0.88, 0.96, 0.92], plan: [0.94, 0.945, 0.95], nose: [0.72, 2.6], tail: [0.42, 2.9],
    flare: [0.028, 0.045], rake: 0.17, dome: 0.024, duck: 0.05, fastback: 0.66,
    lamp: [[0.54, 0.64], [0.88, 0.76], [0.93, 0.93], [0.58, 0.8]], projectors: [[0.66, 0.755], [0.78, 0.81]], drl: [[[0.57, 0.67], [0.87, 0.785], [0.915, 0.9]]],
    grille: [[-0.2, 0.2], [0.42, 0.2], [0.5, 0.42], [0.42, 0.62], [-0.2, 0.64]], intake: corner, tailLamp: [[0.4, 0.75], [0.88, 0.75], [0.9, 0.87], [0.42, 0.85]], tailStyle: 'blade', hoodVents: vents,
    exhaust: 'corner4', spokes: 'twin', rimColor: '#8d9196', caliper: '#c9a21a', stripes: 'none', stripeColor: '#e8e4da', number: '07', sponsor: 0,
  },
  'kestrel-r': {
    ...base, hood: [0.78, 0.94, 1.01, 1.02, 1.0], crown: [0.77, 0.94, 0.96, 0.96, 1.0, 0.98], plan: [0.95, 0.965, 0.95], nose: [0.56, 2.9], tail: [0.3, 3.6],
    flare: [0.03, 0.035], rake: 0.12, line: 0.7, scallop: 0.026, dome: 0.014, tumble: 0.84, pinch: 0.05, screenBow: 0.12, fastback: 0.93, kick: 0.13,
    lamp: [[0.5, 0.62], [0.9, 0.66], [0.93, 0.88], [0.54, 0.84]], projectors: [[0.62, 0.735], [0.78, 0.76]], drl: [[[0.53, 0.81], [0.72, 0.835], [0.91, 0.855]], [[0.53, 0.65], [0.55, 0.81]]],
    grille: [[-0.2, 0.12], [0.5, 0.12], [0.58, 0.3], [0.5, 0.5], [-0.2, 0.5]], intake: [[0.68, 0.14], [0.86, 0.18], [0.88, 0.46], [0.72, 0.42]], tailLamp: [[0.58, 0.6], [0.9, 0.6], [0.91, 0.86], [0.62, 0.86]], tailStyle: 'blocks', hoodVents: [[[0.16, 0.3], [0.3, 0.32], [0.3, 0.38], [0.16, 0.36]]],
    exhaust: 'centre', spokes: 'five', rimColor: '#1b1d20', caliper: '#c0241a', stripes: 'sill', stripeColor: '#c0241a', number: '44', sponsor: 4,
  },
  'moraine-v8': {
    ...base, hood: [0.84, 0.98, 1.04, 1.06, 1.03], crown: [0.83, 0.97, 0.98, 0.97, 1.05, 1.01], plan: [0.97, 0.965, 0.96], nose: [0.44, 3.6], tail: [0.32, 3.6],
    flare: [0.022, 0.04], rake: 0.07, line: 0.72, scallop: 0.034, dome: 0.045, duck: 0.03, tumble: 0.79, fastback: 0.55, kick: 0.13,
    lamp: [[0.55, 0.62], [0.91, 0.62], [0.93, 0.82], [0.55, 0.82]], projectors: [[0.65, 0.72], [0.8, 0.72]], drl: [[[0.58, 0.65], [0.72, 0.65]], [[0.74, 0.65], [0.89, 0.65]]],
    grille: [[-0.2, 0.56], [0.5, 0.56], [0.5, 0.84], [-0.2, 0.84]], intake: [[0.2, 0.12], [0.72, 0.12], [0.8, 0.36], [0.26, 0.36]], tailLamp: [[0.36, 0.62], [0.88, 0.62], [0.89, 0.84], [0.36, 0.84]], tailStyle: 'blocks', hoodVents: [[[0.08, 0.32], [0.2, 0.32], [0.2, 0.56], [0.08, 0.56]]],
    exhaust: 'corner4', spokes: 'five', rimColor: '#3a3d40', caliper: '#1d1f22', stripes: 'twin', stripeColor: '#e9e4d6', number: '68', sponsor: 1,
  },
  'solace-e': {
    ...base, hood: [0.72, 0.89, 0.99, 1.05, 1.05], crown: [0.71, 0.9, 0.95, 0.95, 1.01, 1.0], plan: [0.94, 0.965, 0.94], nose: [0.66, 2.7], tail: [0.44, 3],
    flare: [0.018, 0.028], rake: 0.15, line: 0.68, scallop: 0.022, dome: 0.01, duck: 0.04, tumble: 0.81, fastback: 0.68, screenBow: 0.2, kick: 0.12,
    lamp: [[0.52, 0.7], [0.9, 0.76], [0.93, 0.87], [0.54, 0.81]], projectors: [[0.64, 0.765], [0.74, 0.785], [0.84, 0.8]], drl: [[[0.54, 0.79], [0.74, 0.825], [0.915, 0.855]]],
    grille: [[-0.2, 0.1], [0.62, 0.1], [0.7, 0.24], [0.62, 0.34], [-0.2, 0.32]], intake: null, tailLamp: [[-0.2, 0.76], [0.89, 0.76], [0.9, 0.84], [-0.2, 0.84]], tailStyle: 'bar', sideVent: false,
    exhaust: 'none', spokes: 'turbine', rimColor: '#5d6266', caliper: '#2a6a8a', stripes: 'none', stripeColor: '#8fd0e0', number: '19', sponsor: 2,
  },
  'halcyon-s': {
    ...base, hood: [0.52, 0.68, 0.8, 0.99, 0.97], crown: [0.52, 0.81, 0.8, 0.8, 0.99, 0.95], plan: [0.92, 0.93, 0.96], nose: [0.86, 2.4], tail: [0.36, 3.2],
    flare: [0.03, 0.05], rake: 0.2, line: 0.62, scallop: 0.05, dome: 0.014, duck: 0.045, tumble: 0.76, pinch: 0.24, screenBow: 0.26, fastback: 0.6, kick: 0.2,
    lamp: [[0.58, 0.62], [0.88, 0.86], [0.93, 1.02], [0.64, 0.86]], projectors: [[0.71, 0.82], [0.8, 0.88]], drl: [[[0.62, 0.68], [0.75, 0.785], [0.88, 0.89]], [[0.75, 0.785], [0.79, 0.92]]],
    grille: [[-0.2, 0.08], [0.26, 0.08], [0.3, 0.26], [0.2, 0.36], [-0.2, 0.36]], intake: [[0.42, 0.1], [0.86, 0.16], [0.89, 0.5], [0.56, 0.46]], tailLamp: [[0.38, 0.77], [0.9, 0.74], [0.91, 0.82], [0.42, 0.85]], tailStyle: 'blade', hoodVents: [[[0.26, 0.42], [0.4, 0.5], [0.36, 0.66], [0.22, 0.58]]], sideScoop: true, sideVent: false,
    exhaust: 'centre', spokes: 'y', rimColor: '#23262a', caliper: '#d8d8d2', stripes: 'none', stripeColor: '#111315', number: '10', sponsor: 5,
  },
  'sable-rs': {
    ...base, hood: [0.67, 0.84, 0.93, 0.96, 0.94], crown: [0.67, 0.86, 0.88, 0.87, 0.96, 0.92], plan: [0.93, 0.93, 0.94], nose: [0.62, 2.7], tail: [0.36, 3.1],
    flare: [0.045, 0.06], flareSpan: 1.3, rake: 0.13, line: 0.68, scallop: 0.03, dome: 0.026, tumble: 0.8, fastback: 0.6, kick: 0.17,
    lamp: [[0.52, 0.66], [0.9, 0.7], [0.93, 0.86], [0.54, 0.82]], projectors: [[0.64, 0.745], [0.79, 0.775]], drl: [[[0.55, 0.69], [0.72, 0.705], [0.9, 0.73]]],
    grille: wideGrille, intake: corner, tailLamp: [[0.44, 0.68], [0.9, 0.68], [0.91, 0.84], [0.44, 0.84]], tailStyle: 'rings', hoodVents: vents,
    exhaust: 'corner2', spokes: 'mesh', rimColor: '#a88a4a', caliper: '#1a4a8a', stripes: 'offset', stripeColor: '#c8420f', number: '23', sponsor: 3,
  },
  'ironwood-x': {
    ...base, hood: [0.95, 1.1, 1.17, 1.18, 1.15], crown: [0.94, 1.1, 1.12, 1.12, 1.17, 1.14], plan: [0.94, 0.955, 0.95], nose: [0.5, 3.2], tail: [0.3, 3.8], archGap: 0.085,
    flare: [0.055, 0.06], flareSpan: 1.28, rake: 0.1, line: 0.72, scallop: 0.02, dome: 0.03, tumble: 0.86, pinch: 0.05, screenBow: 0.12, fastback: 0.94, kick: 0.16,
    lamp: [[0.52, 0.66], [0.9, 0.68], [0.92, 0.88], [0.54, 0.88]], projectors: [[0.63, 0.775], [0.79, 0.785]], drl: [[[0.55, 0.85], [0.89, 0.855]]],
    grille: [[-0.2, 0.14], [0.5, 0.14], [0.56, 0.36], [0.5, 0.56], [-0.2, 0.56]], intake: corner, tailLamp: [[0.62, 0.6], [0.9, 0.6], [0.91, 0.88], [0.62, 0.88]], tailStyle: 'blocks', hoodVents: [[[0.12, 0.28], [0.32, 0.3], [0.32, 0.44], [0.12, 0.42]]],
    exhaust: 'corner2', spokes: 'rally', rimColor: '#e6e4dc', caliper: '#1d1f22', stripes: 'split', stripeColor: '#20364f', number: '5', sponsor: 6,
  },
  'zephyr-lm': {
    ...base, hood: [0.44, 0.58, 0.7, 0.8, 0.74], crown: [0.46, 0.83, 0.74, 0.7, 0.87, 0.74], plan: [0.96, 0.9, 0.97], nose: [0.6, 2.8], tail: [0.3, 3.8],
    flare: [0.012, 0.012], rake: 0.16, line: 0.6, scallop: 0.09, dome: 0, tumble: 0.72, pinch: 0.42, screenBow: 0.3, fastback: 0.72, kick: 0.24,
    lamp: [[0.62, 0.66], [0.9, 0.78], [0.93, 1.1], [0.68, 1.0]], projectors: [[0.74, 0.86], [0.82, 0.95]], drl: [[[0.66, 0.73], [0.78, 0.785], [0.89, 0.84]], [[0.67, 0.8], [0.7, 0.95]]],
    grille: [[-0.2, 0.1], [0.3, 0.1], [0.36, 0.3], [0.26, 0.44], [-0.2, 0.44]], intake: [[0.5, 0.1], [0.86, 0.14], [0.88, 0.42], [0.56, 0.42]], tailLamp: [[0.74, 0.42], [0.88, 0.42], [0.9, 0.9], [0.78, 0.9]], tailStyle: 'blade', hoodVents: [[[0.66, -0.12], [0.84, -0.12], [0.84, 0.06], [0.66, 0.06]]], sideScoop: true,
    exhaust: 'side', spokes: 'y', rimColor: '#1b1d20', caliper: '#c8420f', stripes: 'split', stripeColor: '#c8420f', number: '51', sponsor: 0,
  },
};
