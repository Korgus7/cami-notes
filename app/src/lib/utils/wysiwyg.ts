import { marked } from 'marked';
import DOMPurify from 'dompurify';

/**
 * Converts stored Markdown into clean, editable HTML for the WYSIWYG editor.
 * Returns an empty string for blank notes so CSS `:empty::before` shows the placeholder.
 */
export function markdownToEditorHtml(source: string): string {
  const normalized = source.replace(/\r\n?/g, '\n').replace(/[\u2028\u2029]/g, '\n');
  if (!normalized.trim()) {
    return '';
  }

  const withBlankSpacers = normalized.replace(/\n{3,}/g, (match) => {
    const extra = match.length - 2;
    return '\n\n' + '<p><br></p>\n'.repeat(extra) + '\n';
  });

  const rawHtml = marked.parse(withBlankSpacers, {
    async: false,
    gfm: true,
    breaks: true
  }) as string;

  const cleanHtml = DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    ADD_ATTR: ['type', 'checked', 'disabled', 'class', 'contenteditable']
  });

  // Convert disabled GFM checkboxes into interactive, non-editable checkbox widgets inside editable <li>
  const container = document.createElement('div');
  container.innerHTML = cleanHtml;

  const checkboxes = container.querySelectorAll('input[type="checkbox"]');
  for (const cb of checkboxes) {
    const input = cb as HTMLInputElement;
    const isChecked = input.hasAttribute('checked') || input.checked;
    input.removeAttribute('disabled');
    input.setAttribute('contenteditable', 'false');
    input.classList.add('md-task-checkbox');
    if (isChecked) {
      input.setAttribute('checked', '');
    } else {
      input.removeAttribute('checked');
    }

    const li = input.closest('li');
    if (li) {
      li.classList.add('task-item');
      if (isChecked) li.classList.add('task-done');
      const ul = li.closest('ul');
      if (ul) ul.classList.add('task-list');
    }
  }

  return container.innerHTML;
}

function escapeInline(text: string): string {
  return text.replace(/\u00a0/g, ' ');
}

function serializeInlineChildren(el: Node): string {
  let out = '';
  for (const child of Array.from(el.childNodes)) {
    out += serializeNode(child, true);
  }
  return out;
}

function serializeBlockChildren(el: Node): string {
  const parts: string[] = [];
  let inlineBuf = '';

  const flushInline = () => {
    const cleaned = inlineBuf.replace(/[ \t]+\n/g, '\n');
    if (cleaned !== '') {
      parts.push(cleaned);
    }
    inlineBuf = '';
  };

  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      const tag = (child as HTMLElement).tagName.toLowerCase();
      if (
        tag === 'p' ||
        tag === 'div' ||
        tag === 'h1' ||
        tag === 'h2' ||
        tag === 'h3' ||
        tag === 'h4' ||
        tag === 'h5' ||
        tag === 'h6' ||
        tag === 'ul' ||
        tag === 'ol' ||
        tag === 'blockquote' ||
        tag === 'pre' ||
        tag === 'hr'
      ) {
        flushInline();
        const blockText = serializeNode(child, false);
        parts.push(blockText);
        continue;
      }
    }
    inlineBuf += serializeNode(child, true);
  }

  flushInline();
  return parts.join('\n');
}

function wrapInline(marker: string, inner: string): string {
  if (!inner.trim()) return inner;
  const leading = inner.match(/^\s*/)?.[0] ?? '';
  const trailing = inner.match(/\s*$/)?.[0] ?? '';
  const core = inner.slice(leading.length, inner.length - trailing.length);
  if (!core) return inner;
  // Avoid double-wrapping identical marker
  if (core.startsWith(marker) && core.endsWith(marker) && core.length > marker.length * 2) {
    return `${leading}${core}${trailing}`;
  }
  return `${leading}${marker}${core}${marker}${trailing}`;
}

function serializeNode(node: Node, inlineContext: boolean): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeInline(node.textContent ?? '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === 'input' && (el as HTMLInputElement).type === 'checkbox') {
    return '';
  }

  if (tag === 'br') {
    return '\n';
  }

  if (tag === 'hr') {
    return '\n---\n';
  }

  if (tag === 'strong' || tag === 'b') {
    return wrapInline('**', serializeInlineChildren(el));
  }

  if (tag === 'em' || tag === 'i') {
    return wrapInline('*', serializeInlineChildren(el));
  }

  if (tag === 's' || tag === 'del' || tag === 'strike') {
    return wrapInline('~~', serializeInlineChildren(el));
  }

  if (tag === 'code') {
    const parentTag = el.parentElement?.tagName.toLowerCase();
    const raw = (el.textContent ?? '').replace(/\u00a0/g, ' ');
    if (parentTag === 'pre') {
      return raw;
    }
    if (!raw.trim()) return raw;
    return wrapInline('`', raw.replace(/`/g, "'"));
  }

  if (tag === 'pre') {
    const raw = (el.textContent ?? '').replace(/\u00a0/g, ' ').replace(/\n+$/, '');
    return `\n\`\`\`\n${raw}\n\`\`\`\n`;
  }

  if (tag === 'a') {
    const href = (el.getAttribute('href') ?? '').trim();
    const text = serializeInlineChildren(el).trim();
    if (!href) return text;
    if (!text || text === href) return href;
    return `[${text}](${href})`;
  }

  if (/^h[1-6]$/.test(tag)) {
    const level = Number(tag.slice(1));
    const text = serializeInlineChildren(el).replace(/\n+/g, ' ').trim();
    if (!text) return '';
    return `${'#'.repeat(level)} ${text}\n`;
  }

  if (tag === 'blockquote') {
    const inner = serializeBlockChildren(el).trim();
    if (!inner) return '';
    const quoted = inner
      .split('\n')
      .map((line) => (line.trim() ? `> ${line}` : '>'))
      .join('\n');
    return `${quoted}\n`;
  }

  if (tag === 'ul' || tag === 'ol') {
    const lines: string[] = [];
    let index = 1;
    for (const child of Array.from(el.children)) {
      if (child.tagName.toLowerCase() !== 'li') continue;
      const li = child as HTMLLIElement;
      const cb = li.querySelector(':scope > input[type="checkbox"]') as HTMLInputElement | null;
      const text = serializeInlineChildren(li).replace(/^\s+/, '').replace(/\n+$/, '');
      if (cb) {
        const mark = cb.checked ? 'x' : ' ';
        lines.push(`- [${mark}] ${text}`);
      } else if (tag === 'ol') {
        lines.push(`${index++}. ${text}`);
      } else {
        lines.push(`- ${text}`);
      }
    }
    return lines.length > 0 ? `${lines.join('\n')}\n` : '';
  }

  if (tag === 'p' || tag === 'div') {
    // Check if it's purely an intentional empty line (<p><br></p> or <div><br></div>)
    if (
      el.childNodes.length === 1 &&
      el.firstChild?.nodeType === Node.ELEMENT_NODE &&
      (el.firstChild as HTMLElement).tagName.toLowerCase() === 'br'
    ) {
      return '';
    }
    const content = inlineContext ? serializeInlineChildren(el) : serializeBlockChildren(el);
    return content.replace(/\n$/, '');
  }

  // Fallback for <span>, <font>, etc. (preserve styled bold/italic spans from contenteditable)
  let text = serializeInlineChildren(el);
  const fw = el.style?.fontWeight;
  if (fw === 'bold' || (fw && Number(fw) >= 600)) {
    text = wrapInline('**', text);
  }
  if (el.style?.fontStyle === 'italic') {
    text = wrapInline('*', text);
  }
  return text;
}

/**
 * Serializes a contenteditable DOM root back into clean Markdown for E2EE storage & sync.
 */
export function editorElementToMarkdown(root: HTMLElement): string {
  const raw = serializeBlockChildren(root)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n');

  if (!raw.trim()) {
    return '';
  }
  return raw.replace(/^\n+|\n+$/g, '');
}
