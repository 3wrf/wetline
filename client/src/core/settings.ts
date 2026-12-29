import { cleanProfile } from '@shared/race/room.ts';
import type { Profile } from '@shared/net/protocol.ts';
import { DEFAULT_GRADE, LUT_PRESETS, type GradeSettings } from '../render/grade.ts';
import { cleanBuild, type Build } from '@shared/vehicle/build.ts';
import { CARS } from '@shared/vehicle/cars.ts';
import { QUALITY, type QualityId } from '../render/quality.ts';

/** How much the car helps. `help` feeds the steering and stability; `brake` slows for corners. */
export const DRIVING = {
  relaxed: { help: 1, brake: false, note: 'You do all the driving. The car only stops slides from getting away.' },
  guided: { help: 1, brake: true, note: 'Like Relaxed, and the car also brakes for corners by itself.' },
  balanced: { help: 0.7, brake: false, note: 'Less slide control, so the car can get loose.' },
  pure: { help: 0, brake: false, note: 'No help at all. Best with a gamepad.' },
} as const;
export type DrivingId = keyof typeof DRIVING;

export const VIEWS = { chase: 'Behind', far: 'Far behind', driver: 'Driver', bonnet: 'Bonnet' } as const;
export type ViewId = keyof typeof VIEWS;

export interface Settings { profile: Profile; /** When the builds last changed, and whose they are, so another computer can tell which copy is newer. */ garageAt: number; garageOf: string; /** The driver's own build of every car they have touched. */ builds: Record<string, Build>; view: ViewId; quality: QualityId; /** Lower detail automatically when frames run long. */ autoQuality: boolean; grade: GradeSettings; volume: number; /** The car radio: playing or not, and how loud beside everything else. */ radio: boolean; music: number; driving: DrivingId }
const KEY = 'wetline.settings';

export function loadSettings(): Settings {
  let s: Partial<Settings> = {};
  try { s = JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { /* unreadable storage: use defaults */ }
  const grade = { ...DEFAULT_GRADE, ...s.grade };
  if (!LUT_PRESETS.includes(grade.preset)) grade.preset = DEFAULT_GRADE.preset;
  // Grain used to be strong enough to look like a dirty lens.
  if (s.grade && s.grade.motion === undefined) grade.grain = Math.min(grade.grain, DEFAULT_GRADE.grain);
  const profile = cleanProfile(s.profile), old = (s.profile as { paint?: unknown } | undefined)?.paint, builds: Record<string, Build> = {};
  for (const c of CARS) { const b = (s.builds as Record<string, unknown> | undefined)?.[c.id]; if (b) builds[c.id] = cleanBuild(c.id, b); }
  // Colour picked before cars could be customised.
  if (!s.builds && old) profile.build = cleanBuild(profile.car, { paint: old });
  if (builds[profile.car]) profile.build = builds[profile.car]!;
  return {
    profile, builds,
    garageAt: Number(s.garageAt) || 0, garageOf: typeof s.garageOf === 'string' ? s.garageOf : '',
    view: s.view && s.view in VIEWS ? s.view : 'chase',
    quality: s.quality && s.quality in QUALITY ? s.quality : 'high',
    autoQuality: s.autoQuality ?? true,
    grade,
    driving: s.driving && s.driving in DRIVING ? s.driving : 'relaxed',
    volume: typeof s.volume === 'number' ? s.volume : 0.6,
    radio: s.radio ?? true,
    music: typeof s.music === 'number' ? s.music : 0.5,
  };
}
export function saveSettings(s: Settings) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private browsing: settings last for this visit */ }
}
