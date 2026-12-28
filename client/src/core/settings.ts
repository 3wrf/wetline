import { cleanProfile } from '@shared/race/room.ts';
import type { Profile } from '@shared/net/protocol.ts';
import { DEFAULT_GRADE, LUT_PRESETS, type GradeSettings } from '../render/grade.ts';
import { QUALITY, type QualityId } from '../render/quality.ts';

export interface Settings { profile: Profile; quality: QualityId; /** Lower detail automatically when frames run long. */ autoQuality: boolean; grade: GradeSettings; volume: number }
const KEY = 'wetline.settings';

export function loadSettings(): Settings {
  let s: Partial<Settings> = {};
  try { s = JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { /* unreadable storage: use defaults */ }
  const grade = { ...DEFAULT_GRADE, ...s.grade };
  if (!LUT_PRESETS.includes(grade.preset)) grade.preset = DEFAULT_GRADE.preset;
  return {
    profile: cleanProfile(s.profile),
    quality: s.quality && s.quality in QUALITY ? s.quality : 'high',
    autoQuality: s.autoQuality ?? true,
    grade,
    volume: typeof s.volume === 'number' ? s.volume : 0.6,
  };
}
export function saveSettings(s: Settings) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private browsing: settings last for this visit */ }
}
