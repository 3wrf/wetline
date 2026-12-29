import type { QualityId } from './quality.ts';

const WINDOW = 40;
/** A struggling machine must not wait forty slow frames for help. */
const WINDOW_MS = 700;
/** Below this many frames a second, something has to give. */
const SLOW_MS = 1000 / 45;
/** Smaller than this and the picture turns soft, which is worse to look at than a few lost frames. */
export const MIN_SCALE = 0.7;
/** Except when driving itself would suffer: under about 33 frames a second, a little more goes. */
const LAST_SCALE = 0.62, CRAWL_MS = 30;
/** Menus show one car up close, where softness is plain to see and a frame or two is not. */
const MENU_SCALE = 0.9;
const FAST_MS = 1000 / 58;

export type Step = { scale: number } | { quality: QualityId } | null;

/**
 * Watches frame time and decides what to trade. Resolution goes first because
 * it changes smoothly; detail drops only when that is not enough. The median
 * is used so one long frame (a track loading) does not count.
 */
export class AutoQuality {
  private samples: number[] = [];
  private spent = 0;
  private calm = 0;

  reset() { this.samples = []; this.spent = 0; this.calm = 0; }

  frame(ms: number, scale: number, quality: QualityId, mayChangeDetail: boolean): Step {
    this.samples.push(ms);
    this.spent += ms;
    const n = this.samples.length;
    if (n < WINDOW && (n < 5 || this.spent < WINDOW_MS)) return null;
    const mid = this.samples.sort((a, b) => a - b)[n >> 1]!;
    this.samples = [];
    this.spent = 0;
    const floor = mayChangeDetail ? MENU_SCALE : mid > CRAWL_MS ? LAST_SCALE : MIN_SCALE;
    if (scale < floor && mayChangeDetail) return { scale: floor };
    if (mid > SLOW_MS) {
      this.calm = 0;
      // Hopeless as it stands: go straight to the lightest settings, even mid-race.
      if (mid > SLOW_MS * 2.6 && quality !== 'low') return { quality: 'low' };
      const next = mayChangeDetail ? (quality === 'high' ? 'medium' : quality === 'medium' ? 'low' : null) : null;
      // Far off the pace: changing detail saves several slow rounds of resizing.
      if (next && (mid > SLOW_MS * 1.6 || scale <= 0.9)) return { quality: next };
      return scale > floor + 0.01 ? { scale: Math.max(floor, scale * Math.max(0.75, Math.sqrt(SLOW_MS / mid))) } : null;
    }
    // Climb back slowly, or it would oscillate.
    if (mid < FAST_MS && scale < 1 && ++this.calm >= 6) { this.calm = 0; return { scale: Math.min(1, scale + 0.08) }; }
    return null;
  }
}

/** Where automatic detail starts, judged by the graphics chip's name. Measured frame times take over from there. */
export function startingQuality(gpu: string): QualityId {
  if (/swiftshader|basic render|llvmpipe|mali|adreno [1-6]|powervr/i.test(gpu)) return 'low';
  if (/\b(u?hd|iris|vega \d+)\b.*graphics|intel.*graphics|radeon\(tm\) graphics|adreno|apple m1\b/i.test(gpu)) return 'medium';
  return 'high';
}
