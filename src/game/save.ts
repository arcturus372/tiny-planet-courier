import type { QualitySetting } from '../gfx/quality';

export interface SaveData { best: number; volume: number; muted: boolean; reducedMotion: boolean; seenControls: boolean; quality: QualitySetting }

const KEY = 'tiny-planet-courier';

/** Local storage that shrugs off being unavailable or corrupt. */
export function loadSave(): SaveData {
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const data: SaveData = { best: 0, volume: 0.7, muted: false, reducedMotion: reduced, seenControls: false, quality: 'auto' };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<SaveData> | null;
    if (raw && typeof raw === 'object') {
      if (Number.isFinite(raw.best) && raw.best! > 0) data.best = Math.floor(raw.best!);
      if (Number.isFinite(raw.volume)) data.volume = Math.min(1, Math.max(0, raw.volume!));
      if (['auto', 'low', 'medium', 'high', 'ultra'].includes(raw.quality!)) data.quality = raw.quality!;
      for (const k of ['muted', 'reducedMotion', 'seenControls'] as const) if (typeof raw[k] === 'boolean') data[k] = raw[k]!;
    }
  } catch { /* play on without saved data */ }
  return data;
}

export function storeSave(data: SaveData): void {
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* private mode, full disk... */ }
}
