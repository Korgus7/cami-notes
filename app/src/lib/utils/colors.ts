const LEGACY_PRESET_HEX: Record<string, string> = {
  yellow: '#fef3c7',
  blue: '#dbeafe',
  green: '#dcfce7',
  pink: '#fce7f3',
  purple: '#f3e8ff',
  orange: '#ffedd5',
  gray: '#e5e7eb'
};

export function normalizeNoteHexColor(color?: string | null): string | null {
  if (!color || color === 'default') return null;
  const trimmed = color.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  if (trimmed in LEGACY_PRESET_HEX) return LEGACY_PRESET_HEX[trimmed];
  return null;
}

function isDarkHex(hex: string): boolean {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  // Perceived luminance (0..255)
  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
  return luminance < 138;
}

/**
 * Returns inline CSS variables for a custom note background color,
 * automatically choosing high-contrast dark or light text.
 */
export function getCustomNoteStyle(color?: string | null): string {
  const hex = normalizeNoteHexColor(color);
  if (!hex) return '';

  const dark = isDarkHex(hex);
  const fg = dark ? '#f4f6fb' : '#141824';
  const secondary = dark ? 'rgba(244, 246, 251, 0.78)' : 'rgba(20, 24, 36, 0.72)';
  const muted = dark ? 'rgba(244, 246, 251, 0.56)' : 'rgba(20, 24, 36, 0.52)';
  const border = dark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(15, 23, 42, 0.16)';

  return `--note-bg:${hex};--note-fg:${fg};--note-secondary:${secondary};--note-muted:${muted};--note-border:${border};`;
}
