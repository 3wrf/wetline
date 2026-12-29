/**
 * The firing order, which is what the ear tells engines apart by. `at` is where in the two-turn cycle each
 * cylinder fires, `bank` which of two exhausts it goes down, and the pipes set the note those pulses ring at.
 */
export interface Firing {
  at: readonly number[];
  bank: readonly number[];
  /** Loudness of each cylinder. Uneven ones give a burble. */
  amp: readonly number[];
  /** Resonant pitch of each exhaust, Hz. */
  pipe: readonly [number, number];
  /** 0 dull .. 0.95 ringing. */
  ring: number;
  /** Pulse length as a share of the cycle. Short is raspy. */
  width: number;
  /** Cycle to cycle variation at idle: a lumpy cam. */
  lope: number;
  /** Rush of gas along with each pulse. */
  breath: number;
}
/** How each car turns a recorded engine into its own. */
export interface Voice {
  bank: 'fa20' | 'i4' | 'i6' | 'flat6' | 'v8' | 'v12' | 'electric';
  firing: Firing | null;
  /** Share of the modelled exhaust against the recording, at the redline. It leads at idle. */
  model: number;
  /** Body and exhaust resonances: Hz, dB, Q. */
  eq: readonly (readonly [number, number, number])[];
  drive: number;
  turbo: number;
  /** Straight-cut gear whine, for race cars. */
  gearWhine?: number;
  /** Likelihood of crackles when lifting off at high revs. */
  pops: number;
  level: number;
}
const even = (n: number) => Array.from({ length: n }, (_, i) => i / n);
/** Cross-plane V8: even firing, but left and right pipes get an uneven share, hence the burble. */
const CROSSPLANE = [0, 1, 1, 0, 1, 0, 0, 1];

export const VOICES: Record<string, Voice> = {
  // Refined V8: deep and rounded, opening to a clean roar.
  'vanta-gt': { bank: 'v8', firing: { at: even(8), bank: CROSSPLANE, amp: [1, 0.9, 1, 0.92, 1, 0.9, 0.96, 1], pipe: [118, 131], ring: 0.62, width: 0.05, lope: 0.1, breath: 0.25 }, model: 0.4, eq: [[90, 4, 0.8], [520, 3, 1], [2600, 2, 0.7]], drive: 1.5, turbo: 0, pops: 0.45, level: 1 },
  // Four cylinders, high and buzzy, with an induction honk.
  'kestrel-r': { bank: 'i4', firing: { at: even(4), bank: [0, 0, 0, 0], amp: [1, 0.94, 0.97, 1], pipe: [236, 236], ring: 0.7, width: 0.075, lope: 0.05, breath: 0.35 }, model: 0.55, eq: [[210, 4, 1], [1150, 5, 1.1], [3400, 3, 0.8], [70, -5, 0.8]], drive: 1.5, turbo: 0, pops: 0.7, level: 0.92 },
  // Old-school muscle: lumpy cam, long pipes, all chest.
  'moraine-v8': { bank: 'v8', firing: { at: [0, 0.121, 0.254, 0.372, 0.497, 0.63, 0.744, 0.878], bank: CROSSPLANE, amp: [1, 0.7, 1.05, 0.8, 1, 0.66, 1.1, 0.82], pipe: [62, 74], ring: 0.74, width: 0.075, lope: 0.42, breath: 0.2 }, model: 0.62, eq: [[58, 7, 0.8], [210, 5, 1], [3200, -6, 0.6]], drive: 2.2, turbo: 0, pops: 0.6, level: 1.12 },
  'solace-e': { bank: 'electric', firing: null, model: 0, eq: [], drive: 1, turbo: 0, pops: 0, level: 0.5 },
  // V12: twelve small pulses blur into a howl.
  'halcyon-s': { bank: 'v12', firing: { at: even(12), bank: [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1], amp: Array.from({ length: 12 }, (_, i) => 1 - (i % 3) * 0.05), pipe: [310, 342], ring: 0.66, width: 0.035, lope: 0.04, breath: 0.3 }, model: 0.42, eq: [[340, 3, 0.8], [1700, 6, 0.8], [4600, 5, 0.7], [90, -4, 0.8]], drive: 1.9, turbo: 0, pops: 0.35, level: 0.93 },
  // Straight six with a turbo: smooth, metallic, a whistle on top.
  'sable-rs': { bank: 'i6', firing: { at: even(6), bank: [0, 0, 0, 1, 1, 1], amp: [1, 0.96, 1, 0.95, 1, 0.97], pipe: [168, 176], ring: 0.7, width: 0.055, lope: 0.06, breath: 0.3 }, model: 0.4, eq: [[140, 3, 0.8], [760, 4, 1]], drive: 1.5, turbo: 0.55, pops: 0.6, level: 1 },
  // Boxer four with unequal headers: the off-beat rally rumble, and anti-lag bangs.
  'ironwood-x': { bank: 'fa20', firing: { at: [0, 0.285, 0.5, 0.785], bank: [0, 1, 0, 1], amp: [1, 0.62, 0.95, 0.6], pipe: [92, 104], ring: 0.72, width: 0.085, lope: 0.16, breath: 0.4 }, model: 0.55, eq: [[82, 6, 0.9], [330, 4, 0.9], [2200, 1, 0.8]], drive: 2, turbo: 1, pops: 1, level: 1.05 },
  // Race V6: hard-edged, with straight-cut gears screaming over it.
  'zephyr-lm': { bank: 'i6', firing: { at: [0, 0.15, 0.333, 0.483, 0.667, 0.817], bank: [0, 1, 0, 1, 0, 1], amp: [1, 0.85, 1, 0.85, 1, 0.85], pipe: [262, 300], ring: 0.6, width: 0.032, lope: 0.12, breath: 0.45 }, model: 0.6, eq: [[260, 3, 0.8], [1350, 5, 0.9], [4000, 4, 0.7]], drive: 2.4, turbo: 0.25, gearWhine: 1, pops: 0.8, level: 1 },
  // Naturally aspirated straight six: silky low down, a clear cry at the top.
  'larkspur-s6': { bank: 'i6', firing: { at: even(6), bank: [0, 0, 0, 1, 1, 1], amp: [1, 0.93, 1.02, 0.95, 1, 0.92], pipe: [205, 214], ring: 0.76, width: 0.046, lope: 0.08, breath: 0.24 }, model: 0.46, eq: [[165, 4, 0.8], [900, 5, 1.2], [2700, 3, 0.8]], drive: 1.6, turbo: 0, pops: 0.5, level: 0.98 },
  // Flat six: a hollow, rising wail.
  'meridian-c': { bank: 'flat6', firing: { at: even(6), bank: [0, 1, 0, 1, 0, 1], amp: [1, 0.86, 1, 0.86, 1, 0.86], pipe: [196, 222], ring: 0.78, width: 0.045, lope: 0.07, breath: 0.28 }, model: 0.5, eq: [[180, 3, 0.8], [980, 6, 1.4], [3000, 3, 0.8]], drive: 1.7, turbo: 0, pops: 0.4, level: 0.97 },
};
