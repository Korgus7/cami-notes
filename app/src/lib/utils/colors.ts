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
 * automatically inverting text, pills, badges, borders, code blocks, and icons
 * so dark note backgrounds always get crisp light text and light backgrounds get dark text.
 */
export function getCustomNoteStyle(color?: string | null): string {
  const hex = normalizeNoteHexColor(color);
  if (!hex) return '';

  const dark = isDarkHex(hex);
  const fg = dark ? '#f4f6fb' : '#141824';
  const secondary = dark ? 'rgba(244, 246, 251, 0.82)' : 'rgba(20, 24, 36, 0.76)';
  const muted = dark ? 'rgba(244, 246, 251, 0.62)' : 'rgba(20, 24, 36, 0.56)';
  const border = dark ? 'rgba(255, 255, 255, 0.2)' : 'rgba(15, 23, 42, 0.16)';
  const subtle = dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(15, 23, 42, 0.08)';
  const hover = dark ? 'rgba(255, 255, 255, 0.2)' : 'rgba(15, 23, 42, 0.14)';
  const accentSoft = dark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(15, 23, 42, 0.1)';
  const accentText = dark ? '#ffffff' : '#141824';
  const pin = dark ? '#fde047' : '#92400e';

  return [
    `--note-bg:${hex}`,
    `--note-fg:${fg}`,
    `--note-secondary:${secondary}`,
    `--note-muted:${muted}`,
    `--note-border:${border}`,
    `--text-primary:${fg}`,
    `--text-secondary:${secondary}`,
    `--text-muted:${muted}`,
    `--border:${border}`,
    `--border-strong:${border}`,
    `--bg-subtle:${subtle}`,
    `--bg-hover:${hover}`,
    `--bg-code:${subtle}`,
    `--accent-soft:${accentSoft}`,
    `--accent-text:${accentText}`,
    `--pin:${pin}`
  ].join(';') + ';';
}
