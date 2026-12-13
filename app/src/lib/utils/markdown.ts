import { marked } from 'marked';
import DOMPurify from 'dompurify';

marked.setOptions({
  gfm: true,
  breaks: true
});

export function renderMarkdown(source: string): string {
  if (!source.trim()) {
    return '<p class="md-empty">Prázdna poznámka…</p>';
  }

  const rawHtml = marked.parse(source, { async: false }) as string;

  const cleanHtml = DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    ADD_ATTR: ['type', 'checked', 'disabled', 'data-task-index']
  });

  // Enable task-list checkboxes and tag them with sequential index for interactive toggling
  let taskIdx = 0;
  return cleanHtml.replace(
    /<input([^>]*type="checkbox"[^>]*)>/gi,
    (_match, attrs: string) => {
      const cleaned = attrs.replace(/\s*disabled(?:="[^"]*")?/gi, '');
      const idx = taskIdx++;
      return `<input${cleaned} data-task-index="${idx}" class="md-task-checkbox">`;
    }
  );
}

/**
 * Toggles the N-th Markdown task checkbox (- [ ] / - [x]) in source text.
 */
export function toggleCheckboxInMarkdown(source: string, targetIndex: number): string {
  let current = 0;
  return source.replace(
    /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\])/gm,
    (full, prefix: string, state: string, suffix: string) => {
      if (current++ === targetIndex) {
        return `${prefix}${state.toLowerCase() === 'x' ? ' ' : 'x'}${suffix}`;
      }
      return full;
    }
  );
}

/**
 * Produces a clean plain-text preview snippet from Markdown content.
 */
export function extractPreviewSnippet(md: string, maxLength = 120): string {
  const plain = md
    .replace(/```[\s\S]*?```/g, ' [kód] ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, '☐ ')
    .replace(/^\s*[-*+>]\s+/gm, '')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (plain.length <= maxLength) return plain;
  return plain.slice(0, maxLength - 1).trimEnd() + '…';
}

export function formatRelativeTime(timestampMs: number): string {
  const diffSec = Math.floor((Date.now() - timestampMs) / 1000);
  if (diffSec < 45) return 'práve teraz';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `pred ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `pred ${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'včera';
  if (diffDays < 7) return `pred ${diffDays} dňami`;

  return new Intl.DateTimeFormat('sk-SK', {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric'
  }).format(new Date(timestampMs));
}

export function countWords(text: string): { words: number; chars: number } {
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  return { words, chars: text.length };
}
