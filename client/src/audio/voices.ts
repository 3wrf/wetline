/** How each car turns a recorded engine into its own. */
export interface Voice {
  bank: 'fa20' | 'i6' | 'v8' | 'v12' | 'electric';
  /** Pitch at the redline, relative to the top of the recording. */
  top: number;
  /** Body and exhaust resonances: Hz, dB, Q. */
  eq: readonly (readonly [number, number, number])[];
  drive: number;
  turbo: number;
  /** Likelihood of crackles when lifting off at high revs. */
  pops: number;
  level: number;
}
export const VOICES: Record<string, Voice> = {
  'vanta-gt': { bank: 'v8', top: 1.16, eq: [[90, 4, 0.8], [520, 3, 1], [2600, 2, 0.7]], drive: 1.5, turbo: 0, pops: 0.45, level: 1 },
  'kestrel-r': { bank: 'fa20', top: 1.1, eq: [[180, 3, 0.9], [900, 3, 1], [3200, 2, 0.8]], drive: 1.3, turbo: 0.6, pops: 0.7, level: 0.95 },
  'moraine-v8': { bank: 'v8', top: 0.92, eq: [[62, 7, 0.8], [230, 4, 1], [3500, -5, 0.6]], drive: 2.1, turbo: 0, pops: 0.6, level: 1.1 },
  'solace-e': { bank: 'electric', top: 1, eq: [], drive: 1, turbo: 0, pops: 0, level: 0.5 },
  'halcyon-s': { bank: 'v12', top: 1.12, eq: [[320, 3, 0.8], [1500, 5, 0.8], [4200, 4, 0.7]], drive: 1.9, turbo: 0, pops: 0.35, level: 0.95 },
  'sable-rs': { bank: 'i6', top: 1.0, eq: [[120, 3, 0.8], [700, 2, 1]], drive: 1.5, turbo: 0.35, pops: 0.5, level: 1 },
  'ironwood-x': { bank: 'fa20', top: 0.92, eq: [[85, 6, 0.9], [340, 4, 0.9], [2200, 1, 0.8]], drive: 2, turbo: 1, pops: 1, level: 1.05 },
  'zephyr-lm': { bank: 'i6', top: 1.2, eq: [[240, 2, 0.8], [1200, 4, 0.9], [3800, 3, 0.7]], drive: 2.2, turbo: 0.25, pops: 0.8, level: 1 },
};
