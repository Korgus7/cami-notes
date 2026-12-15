import type { AppPrefs } from '$lib/types';

const PREFS_KEY = 'cami_notes_prefs_v2';

export const MIN_FONT_SIZE = 13;
export const MAX_FONT_SIZE = 24;
export const DEFAULT_FONT_SIZE = 16;

const DEFAULT_PREFS: AppPrefs = {
  theme: 'system',
  edge: 'right',
  alwaysOnTop: false,
  editorMode: 'write',
  lastSelectedNoteId: null,
  fontSize: DEFAULT_FONT_SIZE,
  autostart: null
};

export function clampFontSize(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_FONT_SIZE;
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(value)));
}

export function loadPrefs(): AppPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<AppPrefs>;
    return {
      theme: parsed.theme === 'dark' || parsed.theme === 'light' || parsed.theme === 'system'
        ? parsed.theme
        : DEFAULT_PREFS.theme,
      edge: parsed.edge === 'left' || parsed.edge === 'right'
        ? parsed.edge
        : DEFAULT_PREFS.edge,
      alwaysOnTop: typeof parsed.alwaysOnTop === 'boolean'
        ? parsed.alwaysOnTop
        : DEFAULT_PREFS.alwaysOnTop,
      editorMode: parsed.editorMode === 'write' || parsed.editorMode === 'preview' || parsed.editorMode === 'split'
        ? parsed.editorMode
        : DEFAULT_PREFS.editorMode,
      lastSelectedNoteId: typeof parsed.lastSelectedNoteId === 'string'
        ? parsed.lastSelectedNoteId
        : null,
      fontSize: clampFontSize(parsed.fontSize),
      autostart: typeof parsed.autostart === 'boolean' ? parsed.autostart : null
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(prefs: AppPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore quota errors
  }
}
