export const TAU = Math.PI * 2;
export const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent exponential approach. */
export const damp = (a: number, b: number, rate: number, dt: number) => lerp(a, b, 1 - Math.exp(-rate * dt));
export const wrap = (x: number, n: number) => ((x % n) + n) % n;
export const wrapAngle = (a: number) => {
  const w = wrap(a + Math.PI, TAU);
  return w - Math.PI;
};
/** Signed shortest difference a-b on a loop of length n. */
export const loopDelta = (a: number, b: number, n: number) => {
  const d = wrap(a - b + n / 2, n);
  return d - n / 2;
};

/** Small seeded PRNG, so every client grows an identical world. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
