<script lang="ts">
  import type { EditorViewMode, Note, NoteAttachment, NoteColor } from '$lib/types';
  import type { AiNoteAction } from '$lib/ai/types';
  import { normalizeTag } from '$lib/storage/notesDb';
  import {
    countWords,
    renderMarkdown,
    toggleCheckboxInMarkdown
  } from '$lib/utils/markdown';
  import {
    downloadAttachment,
    formatFileSize,
    isImageAttachment,
    processFilesToAttachments
  } from '$lib/utils/attachments';
  import { getCustomNoteStyle, normalizeNoteHexColor } from '$lib/utils/colors';
  import {
    formatReminderTime,
    fromDatetimeLocalValue,
    getTomorrowMorningMs,
    playReminderChime,
    toDatetimeLocalValue
  } from '$lib/utils/reminders';
  import { openExternalUrl } from '$lib/tauri/panel';
  import { MAX_FONT_SIZE, MIN_FONT_SIZE } from '$lib/storage/prefs';

  interface Props {
    note: Note;
    mode: EditorViewMode;
    canSplit: boolean;
    fontSize: number;
    availableTags: string[];
    saveStatus: 'saved' | 'saving';
    syncBadge: string;
    shortcutHint: string | null;
    aiActive: boolean;
    isRinging: boolean;
    onRunAiAction: (
      action: AiNoteAction,
      customInstruction?: string
    ) => Promise<{ text: string; model: string }>;
    onCreateNoteFromAi: (title: string, content: string) => void;
    onUpdateTitle: (title: string) => void;
    onUpdateContent: (content: string) => void;
    onUpdateTags: (tags: string[]) => void;
    onUpdateColor: (color: NoteColor) => void;
    onUpdateAttachments: (attachments: NoteAttachment[]) => void;
    onUpdateReminder: (reminderAt: number | null) => void;
    onModeChange: (mode: EditorViewMode) => void;
    onChangeFontSize: (next: number) => void;
    onTogglePin: () => void;
    onDelete: () => void;
    onRestore: () => void;
    onPermanentDelete: () => void;
  }

  let {
    note,
    mode,
    canSplit,
    fontSize,
    availableTags,
    saveStatus,
    syncBadge,
    shortcutHint,
    aiActive,
    isRinging,
    onRunAiAction,
    onCreateNoteFromAi,
    onUpdateTitle,
    onUpdateContent,
    onUpdateTags,
    onUpdateColor,
    onUpdateAttachments,
    onUpdateReminder,
    onModeChange,
    onChangeFontSize,
    onTogglePin,
    onDelete,
    onRestore,
    onPermanentDelete
  }: Props = $props();

  let tagDraft = $state('');
  let textareaEl = $state<HTMLTextAreaElement | null>(null);
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let colorInputEl = $state<HTMLInputElement | null>(null);
  let attachBusy = $state(false);
  let attachError = $state<string | null>(null);
  let dragActive = $state(false);
  let lightboxAttachment = $state<NoteAttachment | null>(null);
  let showReminderPicker = $state(false);
  let reminderDraft = $state('');

  const attachments = $derived(note.attachments ?? []);
  const imageAttachments = $derived(attachments.filter(isImageAttachment));
  const fileAttachments = $derived(attachments.filter((a) => !isImageAttachment(a)));

  const activeHexColor = $derived(normalizeNoteHexColor(note.color));
  const customNoteStyle = $derived(getCustomNoteStyle(note.color));

  // Optional AI note action state (only used when aiActive === true)
  let aiLoading = $state(false);
  let aiActionLabel = $state('');
  let aiResult = $state<{ text: string; model: string; action: AiNoteAction } | null>(null);
  let aiError = $state<string | null>(null);
  let showCustomPrompt = $state(false);
  let customPrompt = $state('');
  let previousContentForUndo = $state<string | null>(null);
  let aiCopied = $state(false);
  let lastNoteId = $state('');

  $effect(() => {
    if (note.id !== lastNoteId) {
      lastNoteId = note.id;
      aiResult = null;
      aiError = null;
      showCustomPrompt = false;
      showReminderPicker = false;
      attachError = null;
      lightboxAttachment = null;
      previousContentForUndo = null;
    }
  });

  function toggleReminderPicker() {
    showReminderPicker = !showReminderPicker;
    if (showReminderPicker) {
      const base = note.reminder_at ?? Date.now() + 15 * 60_000;
      reminderDraft = toDatetimeLocalValue(base);
    }
  }

  function applyReminderMs(ms: number | null) {
    onUpdateReminder(ms);
    if (ms) {
      reminderDraft = toDatetimeLocalValue(ms);
    } else {
      showReminderPicker = false;
    }
  }

  async function addFiles(files: FileList | File[]) {
    if (note.deleted || attachBusy) return;
    attachBusy = true;
    attachError = null;
    try {
      const { added, errors } = await processFilesToAttachments(files, attachments);
      if (added.length > 0) {
        onUpdateAttachments([...attachments, ...added]);
      }
      if (errors.length > 0) {
        attachError = errors[0];
      }
    } finally {
      attachBusy = false;
    }
  }

  function removeAttachment(id: string) {
    if (note.deleted) return;
    if (lightboxAttachment?.id === id) {
      lightboxAttachment = null;
    }
    onUpdateAttachments(attachments.filter((a) => a.id !== id));
  }

  function handleFileInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      void addFiles(input.files);
    }
    input.value = '';
  }

  function htmlClipboardToCleanText(html: string): string {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelectorAll('script, style, meta, link').forEach((el) => el.remove());

      const walk = (node: Node): string => {
        if (node.nodeType === Node.TEXT_NODE) {
          return (node.textContent ?? '').replace(/\u00a0/g, ' ');
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return '';
        const el = node as HTMLElement;
        const tag = el.tagName.toLowerCase();

        if (tag === 'br') return '\n';

        const inner = Array.from(el.childNodes).map(walk).join('');

        if (tag === 'li') {
          const clean = inner.trim();
          return clean ? `- ${clean}\n` : '';
        }
        if (tag === 'tr') {
          return inner.trim() + '\n';
        }
        if (tag === 'td' || tag === 'th') {
          return inner.trim() + '  ';
        }
        if (/^h[1-6]$/.test(tag)) {
          const clean = inner.trim();
          return clean ? `\n${clean}\n\n` : '';
        }
        if (tag === 'p' || tag === 'div' || tag === 'section' || tag === 'article' || tag === 'blockquote' || tag === 'pre') {
          const clean = inner.replace(/^\n+|\n+$/g, '');
          return clean ? `${clean}\n` : '\n';
        }
        if (tag === 'ul' || tag === 'ol') {
          return `\n${inner}\n`;
        }
        return inner;
      };

      return walk(doc.body)
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    } catch {
      return '';
    }
  }

  function handleEditorPaste(e: ClipboardEvent) {
    if (note.deleted || !e.clipboardData) return;
    const files: File[] = [];
    for (const item of Array.from(e.clipboardData.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      void addFiles(files);
      return;
    }

    const rawPlain = e.clipboardData.getData('text/plain') ?? '';
    const rawHtml = e.clipboardData.getData('text/html') ?? '';
    if (!rawPlain && !rawHtml) return;

    let cleanText = rawPlain
      .replace(/\r\n?/g, '\n')
      .replace(/[\u2028\u2029]/g, '\n')
      .replace(/\u00a0/g, ' ');

    // If plain text collapsed newlines into one line, recover line breaks from HTML
    if (
      rawHtml &&
      !cleanText.includes('\n') &&
      /<(br|p|div|li|tr|h[1-6])\b/i.test(rawHtml)
    ) {
      const fromHtml = htmlClipboardToCleanText(rawHtml);
      if (fromHtml.includes('\n')) {
        cleanText = fromHtml;
      }
    }

    e.preventDefault();
    if (!textareaEl) return;
    const el = textareaEl;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = note.content.slice(0, start) + cleanText + note.content.slice(end);
    onUpdateContent(next);
    queueMicrotask(() => {
      el.focus();
      const caret = start + cleanText.length;
      el.setSelectionRange(caret, caret);
    });
  }

  function handlePrintNote() {
    window.print();
  }

  function handleDragOver(e: DragEvent) {
    if (note.deleted) return;
    if (e.dataTransfer?.types.includes('Files')) {
      e.preventDefault();
      dragActive = true;
    }
  }

  function handleDragLeave(e: DragEvent) {
    if (e.currentTarget === e.target) {
      dragActive = false;
    }
  }

  function handleDrop(e: DragEvent) {
    dragActive = false;
    if (note.deleted) return;
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      e.preventDefault();
      void addFiles(e.dataTransfer.files);
    }
  }

  async function triggerAiAction(action: AiNoteAction, customText?: string) {
    if (!aiActive || aiLoading || note.deleted) return;
    const labels: Record<AiNoteAction, string> = {
      summarize: 'Zhrnutie',
      rewrite: 'Prepis',
      expand: 'Doplnenie',
      custom: 'AI odpoveď'
    };
    aiLoading = true;
    aiActionLabel = labels[action];
    aiError = null;
    aiResult = null;
    try {
      const res = await onRunAiAction(action, customText);
      aiResult = { text: res.text, model: res.model, action };
      showCustomPrompt = false;
    } catch (err) {
      aiError = err instanceof Error ? err.message : String(err);
    } finally {
      aiLoading = false;
    }
  }

  function applyAiAppend() {
    if (!aiResult) return;
    previousContentForUndo = note.content;
    const sep = note.content.trim() ? '\n\n---\n\n' : '';
    onUpdateContent(note.content + sep + aiResult.text);
    aiResult = null;
  }

  function applyAiReplace() {
    if (!aiResult) return;
    previousContentForUndo = note.content;
    onUpdateContent(aiResult.text);
    aiResult = null;
  }

  function undoAiApply() {
    if (previousContentForUndo === null) return;
    onUpdateContent(previousContentForUndo);
    previousContentForUndo = null;
  }

  async function copyAiResult() {
    if (!aiResult) return;
    try {
      await navigator.clipboard.writeText(aiResult.text);
      aiCopied = true;
      setTimeout(() => (aiCopied = false), 2000);
    } catch {
      // ignore
    }
  }

  const effectiveMode = $derived<EditorViewMode>(
    mode === 'split' && !canSplit ? 'write' : mode
  );

  const renderedHtml = $derived(
    effectiveMode === 'preview' || effectiveMode === 'split'
      ? renderMarkdown(note.content)
      : ''
  );
  const printHtml = $derived(renderMarkdown(note.content));
  const printDate = $derived(
    new Intl.DateTimeFormat('sk-SK', {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(new Date(note.updated_at))
  );

  const stats = $derived(countWords(note.content));

  const tagSuggestions = $derived(
    availableTags.filter((t) => !note.tags.includes(t))
  );

  function addTagFromDraft() {
    const parts = tagDraft
      .split(/[,\s]+/)
      .map(normalizeTag)
      .filter(Boolean);
    if (parts.length === 0) {
      tagDraft = '';
      return;
    }
    const next = Array.from(new Set([...note.tags, ...parts]));
    onUpdateTags(next);
    tagDraft = '';
  }

  function removeTag(tag: string) {
    onUpdateTags(note.tags.filter((t) => t !== tag));
  }

  function handleTagKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTagFromDraft();
    } else if (e.key === 'Backspace' && tagDraft === '' && note.tags.length > 0) {
      onUpdateTags(note.tags.slice(0, -1));
    }
  }

  function applyWrap(before: string, after = before, placeholder = 'text') {
    if (!textareaEl || note.deleted) return;
    const el = textareaEl;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const value = note.content;
    const selected = value.slice(start, end) || placeholder;
    const next = value.slice(0, start) + before + selected + after + value.slice(end);
    onUpdateContent(next);
    queueMicrotask(() => {
      el.focus();
      el.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  }

  function applyLinePrefix(prefix: string) {
    if (!textareaEl || note.deleted) return;
    const el = textareaEl;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const value = note.content;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const lineEndIdx = value.indexOf('\n', end);
    const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
    const block = value.slice(lineStart, lineEnd);
    const updated = block
      .split('\n')
      .map((line) => (line.startsWith(prefix) ? line.slice(prefix.length) : prefix + line))
      .join('\n');
    const next = value.slice(0, lineStart) + updated + value.slice(lineEnd);
    onUpdateContent(next);
    queueMicrotask(() => {
      el.focus();
      el.setSelectionRange(lineStart, lineStart + updated.length);
    });
  }

  function handleEditorKeydown(e: KeyboardEvent) {
    if (note.deleted) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'b') {
        e.preventDefault();
        applyWrap('**', '**', 'tučný text');
      } else if (k === 'i') {
        e.preventDefault();
        applyWrap('*', '*', 'kurzíva');
      }
    } else if (e.key === 'Tab' && textareaEl) {
      e.preventDefault();
      const el = textareaEl;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = note.content.slice(0, start) + '  ' + note.content.slice(end);
      onUpdateContent(next);
      queueMicrotask(() => {
        el.setSelectionRange(start + 2, start + 2);
      });
    }
  }

  function handlePreviewClick(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    // Interactive Markdown checklist toggle
    if (target instanceof HTMLInputElement && target.classList.contains('md-task-checkbox')) {
      if (note.deleted) {
        e.preventDefault();
        return;
      }
      const idx = Number(target.dataset.taskIndex);
      if (!Number.isNaN(idx)) {
        const updated = toggleCheckboxInMarkdown(note.content, idx);
        onUpdateContent(updated);
      }
      return;
    }

    // Open links externally via Tauri opener
    const anchor = target.closest('a');
    if (anchor && anchor.href) {
      e.preventDefault();
      openExternalUrl(anchor.href).catch(() => {});
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<section
  class="editor-pane"
  class:has-tint={Boolean(customNoteStyle)}
  class:drag-over={dragActive}
  style={customNoteStyle}
  ondragover={handleDragOver}
  ondragleave={handleDragLeave}
  ondrop={handleDrop}
>
  <input
    bind:this={fileInputEl}
    type="file"
    multiple
    class="sr-file-input"
    onchange={handleFileInputChange}
  />
  <input
    bind:this={colorInputEl}
    type="color"
    class="sr-file-input"
    value={activeHexColor ?? '#fef3c7'}
    oninput={(e) => onUpdateColor(e.currentTarget.value)}
  />
  {#if note.deleted}
    <div class="trash-banner">
      <span>Táto poznámka je v koši.</span>
      <div class="trash-banner-actions">
        <button class="banner-btn" onclick={onRestore}>Obnoviť</button>
        <button class="banner-btn danger" onclick={onPermanentDelete}>Zmazať natrvalo</button>
      </div>
    </div>
  {/if}

  <div class="editor-head">
    <div class="note-action-bar">
      <div class="head-actions">
        {#if !note.deleted}
          <button
            type="button"
            class="head-btn"
            disabled={attachBusy}
            onclick={() => fileInputEl?.click()}
            title="Priložiť fotku alebo súbor (funguje aj Ctrl+V / potiahnutie)"
            aria-label="Priložiť prílohu"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          </button>
          <button
            type="button"
            class="head-btn palette-btn"
            class:has-color={Boolean(activeHexColor)}
            onclick={() => colorInputEl?.click()}
            title="Vybrať vlastnú farbu pozadia poznámky"
            aria-label="Farba poznámky"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="13.5" cy="6.5" r="0.9" fill="currentColor" />
              <circle cx="17.5" cy="10.5" r="0.9" fill="currentColor" />
              <circle cx="8.5" cy="7.5" r="0.9" fill="currentColor" />
              <circle cx="6.5" cy="12.5" r="0.9" fill="currentColor" />
              <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z" />
            </svg>
          </button>
          {#if activeHexColor}
            <button
              type="button"
              class="head-btn reset-color-btn"
              onclick={() => onUpdateColor('default')}
              title="Zrušiť farbu pozadia"
              aria-label="Zrušiť farbu"
            >
              ↺
            </button>
          {/if}
          <button
            type="button"
            class="head-btn bell-btn"
            class:has-reminder={Boolean(note.reminder_at)}
            class:ringing={isRinging}
            onclick={toggleReminderPicker}
            title={note.reminder_at
              ? `Pripomienka: ${formatReminderTime(note.reminder_at)}`
              : 'Nastaviť pripomienku (dátum a čas)'}
            aria-label="Pripomienka"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill={note.reminder_at ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
          </button>
          <button
            type="button"
            class="head-btn"
            onclick={handlePrintNote}
            title="Vytlačiť poznámku (Ctrl+P)"
            aria-label="Vytlačiť poznámku"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="6 9 6 2 18 2 18 9" />
              <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
              <rect x="6" y="14" width="12" height="8" />
            </svg>
          </button>
          <button
            type="button"
            class="head-btn"
            class:pinned={note.pinned}
            onclick={onTogglePin}
            title={note.pinned ? 'Odopnúť poznámku' : 'Pripnúť navrch'}
            aria-label={note.pinned ? 'Odopnúť poznámku' : 'Pripnúť navrch'}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill={note.pinned ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
            </svg>
          </button>
          <button type="button" class="head-btn danger" onclick={onDelete} title="Presunúť do koša" aria-label="Presunúť do koša">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
            </svg>
          </button>
        {/if}
      </div>

      <div class="font-size-bar" title="Veľkosť písma v poznámke">
        <button
          type="button"
          class="fs-btn"
          disabled={fontSize <= MIN_FONT_SIZE}
          onclick={() => onChangeFontSize(fontSize - 1)}
          title="Zmenšiť písmo"
          aria-label="Zmenšiť písmo"
        >
          A−
        </button>
        <span class="fs-val">{fontSize}</span>
        <button
          type="button"
          class="fs-btn"
          disabled={fontSize >= MAX_FONT_SIZE}
          onclick={() => onChangeFontSize(fontSize + 1)}
          title="Zväčšiť písmo"
          aria-label="Zväčšiť písmo"
        >
          A+
        </button>
      </div>
    </div>

    <input
      type="text"
      class="title-input"
      placeholder="Názov poznámky…"
      value={note.title}
      disabled={note.deleted}
      oninput={(e) => onUpdateTitle(e.currentTarget.value)}
    />
  </div>

  {#if showReminderPicker && !note.deleted}
    <div class="reminder-bar">
      <div class="reminder-top">
        <input
          type="datetime-local"
          class="reminder-input"
          bind:value={reminderDraft}
          onchange={() => {
            const ms = fromDatetimeLocalValue(reminderDraft);
            if (ms) applyReminderMs(ms);
          }}
        />
        <button
          type="button"
          class="rem-btn primary"
          onclick={() => {
            const ms = fromDatetimeLocalValue(reminderDraft);
            if (ms) {
              applyReminderMs(ms);
              showReminderPicker = false;
            }
          }}
        >
          Nastaviť
        </button>
      </div>
      <div class="reminder-presets">
        <button
          type="button"
          class="rem-chip"
          onclick={() => {
            applyReminderMs(Date.now() + 15 * 60_000);
            showReminderPicker = false;
          }}
        >
          +15 min
        </button>
        <button
          type="button"
          class="rem-chip"
          onclick={() => {
            applyReminderMs(Date.now() + 60 * 60_000);
            showReminderPicker = false;
          }}
        >
          +1 hod
        </button>
        <button
          type="button"
          class="rem-chip"
          onclick={() => {
            applyReminderMs(getTomorrowMorningMs(9));
            showReminderPicker = false;
          }}
        >
          Zajtra 9:00
        </button>
        <button
          type="button"
          class="rem-chip"
          onclick={() => playReminderChime()}
          title="Vyskúšať zvuk pripomienky"
        >
          🔊 Test
        </button>
        {#if note.reminder_at}
          <button
            type="button"
            class="rem-chip danger"
            onclick={() => applyReminderMs(null)}
          >
            Zrušiť
          </button>
        {/if}
      </div>
    </div>
  {:else if note.reminder_at && !note.deleted}
    <div class="reminder-pill-row">
      <button
        type="button"
        class="active-reminder-pill"
        class:ringing={isRinging}
        onclick={toggleReminderPicker}
      >
        🔔 {formatReminderTime(note.reminder_at)}
      </button>
      <button
        type="button"
        class="rem-clear-x"
        onclick={() => applyReminderMs(null)}
        title="Zrušiť pripomienku"
      >
        ×
      </button>
    </div>
  {/if}

  <div class="tags-row">
    {#each note.tags as tag (tag)}
      <span class="tag-chip">
        #{tag}
        {#if !note.deleted}
          <button
            type="button"
            class="tag-remove"
            onclick={() => removeTag(tag)}
            title="Odstrániť štítok"
          >
            ×
          </button>
        {/if}
      </span>
    {/each}

    {#if !note.deleted}
      <input
        type="text"
        class="tag-input"
        list="existing-tags-list"
        placeholder="+ štítok"
        bind:value={tagDraft}
        onkeydown={handleTagKeydown}
        onblur={addTagFromDraft}
      />
      <datalist id="existing-tags-list">
        {#each tagSuggestions as suggestion (suggestion)}
          <option value={suggestion}></option>
        {/each}
      </datalist>
    {/if}
  </div>

  <div class="toolbar">
    <div class="mode-tabs" role="tablist">
      <button
        class="mode-tab"
        class:active={effectiveMode === 'write'}
        onclick={() => onModeChange('write')}
      >
        Písať
      </button>
      <button
        class="mode-tab"
        class:active={effectiveMode === 'preview'}
        onclick={() => onModeChange('preview')}
      >
        Náhľad
      </button>
      {#if canSplit}
        <button
          class="mode-tab"
          class:active={effectiveMode === 'split'}
          onclick={() => onModeChange('split')}
        >
          Rozdelene
        </button>
      {/if}
    </div>

    {#if !note.deleted && (effectiveMode === 'write' || effectiveMode === 'split')}
      <div class="fmt-tools">
        <button class="fmt-btn" onclick={() => applyLinePrefix('## ')} title="Nadpis">H</button>
        <button class="fmt-btn" onclick={() => applyWrap('**', '**', 'tučné')} title="Tučné (Ctrl+B)"><b>B</b></button>
        <button class="fmt-btn" onclick={() => applyWrap('*', '*', 'kurzíva')} title="Kurzíva (Ctrl+I)"><i>I</i></button>
        <button class="fmt-btn" onclick={() => applyLinePrefix('- ')} title="Zoznam">•</button>
        <button class="fmt-btn" onclick={() => applyLinePrefix('- [ ] ')} title="Úloha">☑</button>
        <button class="fmt-btn" onclick={() => applyWrap('`', '`', 'kód')} title="Kód">&lt;/&gt;</button>
        <button class="fmt-btn" onclick={() => applyLinePrefix('> ')} title="Citácia">”</button>
      </div>
    {/if}
  </div>

  {#if aiActive && !note.deleted}
    <div class="ai-bar">
      <div class="ai-actions-row">
        <span class="ai-label">✦ AI</span>
        <button
          type="button"
          class="ai-chip"
          disabled={aiLoading}
          onclick={() => void triggerAiAction('summarize')}
        >
          Zhrnúť
        </button>
        <button
          type="button"
          class="ai-chip"
          disabled={aiLoading}
          onclick={() => void triggerAiAction('rewrite')}
        >
          Prepísať
        </button>
        <button
          type="button"
          class="ai-chip"
          disabled={aiLoading}
          onclick={() => void triggerAiAction('expand')}
        >
          Doplniť
        </button>
        <button
          type="button"
          class="ai-chip"
          class:active={showCustomPrompt}
          disabled={aiLoading}
          onclick={() => (showCustomPrompt = !showCustomPrompt)}
        >
          Vlastný…
        </button>
        {#if previousContentForUndo !== null}
          <button type="button" class="ai-undo-btn" onclick={undoAiApply}>
            ↺ Späť pred AI
          </button>
        {/if}
      </div>

      {#if showCustomPrompt}
        <form
          class="ai-custom-form"
          onsubmit={(e) => {
            e.preventDefault();
            if (customPrompt.trim()) {
              void triggerAiAction('custom', customPrompt.trim());
            }
          }}
        >
          <input
            type="text"
            class="ai-custom-input"
            placeholder="Napr. prelož do angličtiny, vytvor checklist…"
            bind:value={customPrompt}
            disabled={aiLoading}
          />
          <button type="submit" class="ai-run-btn" disabled={aiLoading || !customPrompt.trim()}>
            Spustiť
          </button>
        </form>
      {/if}

      {#if aiLoading}
        <div class="ai-status">✦ {aiActionLabel} prebieha…</div>
      {/if}

      {#if aiError}
        <div class="ai-error" role="alert">
          <span>{aiError}</span>
          <button type="button" class="ai-dismiss" onclick={() => (aiError = null)}>×</button>
        </div>
      {/if}

      {#if aiResult}
        <div class="ai-result-card">
          <div class="ai-result-head">
            <span>✦ {aiActionLabel} <small>({aiResult.model})</small></span>
            <button type="button" class="ai-dismiss" onclick={() => (aiResult = null)}>×</button>
          </div>
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="ai-result-body markdown-body" onclick={handlePreviewClick}>
            {@html renderMarkdown(aiResult.text)}
          </div>
          <div class="ai-result-actions">
            <button type="button" class="ai-res-btn primary" onclick={applyAiAppend}>
              Vložiť pod text
            </button>
            <button type="button" class="ai-res-btn" onclick={applyAiReplace}>
              Nahradiť
            </button>
            <button
              type="button"
              class="ai-res-btn"
              onclick={() => {
                if (!aiResult) return;
                const title = `${note.title.trim() || 'Poznámka'} (${aiActionLabel})`;
                onCreateNoteFromAi(title, aiResult.text);
                aiResult = null;
              }}
            >
              Nová poznámka
            </button>
            <button type="button" class="ai-res-btn" onclick={copyAiResult}>
              {aiCopied ? 'Skopírované ✓' : 'Kopírovať'}
            </button>
          </div>
        </div>
      {/if}
    </div>
  {/if}

  <div class="editor-body" class:split={effectiveMode === 'split'}>
    {#if effectiveMode === 'write' || effectiveMode === 'split'}
      <textarea
        bind:this={textareaEl}
        class="md-textarea"
        wrap="soft"
        placeholder="Píš v Markdowne…"
        value={note.content}
        disabled={note.deleted}
        oninput={(e) => onUpdateContent(e.currentTarget.value)}
        onkeydown={handleEditorKeydown}
        onpaste={handleEditorPaste}
        spellcheck="true"
      ></textarea>
    {/if}

    {#if effectiveMode === 'preview' || effectiveMode === 'split'}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="md-preview markdown-body" onclick={handlePreviewClick}>
        {@html renderedHtml}
      </div>
    {/if}
  </div>

  {#if attachBusy || attachError || attachments.length > 0}
    <div class="attachments-tray">
      {#if attachBusy}
        <div class="attach-status">Spracúvam prílohu…</div>
      {/if}

      {#if attachError}
        <div class="attach-error" role="alert">
          <span>{attachError}</span>
          <button type="button" class="ai-dismiss" onclick={() => (attachError = null)}>×</button>
        </div>
      {/if}

      {#if imageAttachments.length > 0}
        <div class="photo-grid">
          {#each imageAttachments as img (img.id)}
            <div class="photo-thumb-wrap">
              <button
                type="button"
                class="photo-thumb-btn"
                onclick={() => (lightboxAttachment = img)}
                title="{img.name} ({formatFileSize(img.size)}) – klikni pre zväčšenie"
              >
                <img src={img.dataUrl} alt={img.name} class="photo-thumb" loading="lazy" />
              </button>
              {#if !note.deleted}
                <button
                  type="button"
                  class="thumb-remove"
                  onclick={() => removeAttachment(img.id)}
                  title="Odstrániť fotku"
                >
                  ×
                </button>
              {/if}
            </div>
          {/each}
        </div>
      {/if}

      {#if fileAttachments.length > 0}
        <div class="file-list">
          {#each fileAttachments as file (file.id)}
            <div class="file-chip">
              <button
                type="button"
                class="file-download"
                onclick={() => downloadAttachment(file)}
                title="Stiahnuť {file.name}"
              >
                <span class="file-icon">📄</span>
                <span class="file-name">{file.name}</span>
                <span class="file-size">{formatFileSize(file.size)}</span>
              </button>
              {#if !note.deleted}
                <button
                  type="button"
                  class="file-remove"
                  onclick={() => removeAttachment(file.id)}
                  title="Odstrániť súbor"
                >
                  ×
                </button>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  {#if dragActive}
    <div class="drop-overlay">
      <span>Pusti sem fotku alebo súbor na priloženie</span>
    </div>
  {/if}

  {#if lightboxAttachment}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="lightbox-backdrop"
      onclick={(e) => {
        if (e.target === e.currentTarget) lightboxAttachment = null;
      }}
    >
      <div class="lightbox-card">
        <div class="lightbox-head">
          <span class="lightbox-title">
            {lightboxAttachment.name} ({formatFileSize(lightboxAttachment.size)})
          </span>
          <div class="lightbox-actions">
            <button
              type="button"
              class="ai-res-btn primary"
              onclick={() => lightboxAttachment && downloadAttachment(lightboxAttachment)}
            >
              Stiahnuť
            </button>
            <button
              type="button"
              class="ai-res-btn"
              onclick={() => (lightboxAttachment = null)}
            >
              Zavrieť
            </button>
          </div>
        </div>
        <div class="lightbox-img-wrap">
          <img src={lightboxAttachment.dataUrl} alt={lightboxAttachment.name} class="lightbox-img" />
        </div>
      </div>
    </div>
  {/if}

  <article class="print-sheet" aria-hidden="true">
    <h1>{note.title.trim() || 'Bez názvu'}</h1>
    <div class="print-meta">
      {printDate}
      {#if note.tags.length > 0}
        · {note.tags.map((t) => `#${t}`).join(' ')}
      {/if}
    </div>
    <div class="markdown-body">
      {@html printHtml}
    </div>
    {#if imageAttachments.length > 0}
      <div class="print-photos">
        {#each imageAttachments as img (img.id)}
          <img src={img.dataUrl} alt={img.name} class="print-photo" />
        {/each}
      </div>
    {/if}
  </article>

  <footer class="status-bar">
    <span class="status-left">
      <span class="status-dot" class:saving={saveStatus === 'saving'}></span>
      {saveStatus === 'saving' ? 'Ukladám…' : syncBadge}
    </span>
    <span class="status-right">
      {stats.words} slov · {stats.chars} znakov
      {#if shortcutHint}
        <span class="shortcut-pill">{shortcutHint}</span>
      {/if}
    </span>
  </footer>
</section>

<style>
  .editor-pane {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--bg-surface);
    transition: background-color 0.16s ease;
  }

  .sr-file-input {
    display: none;
  }

  .editor-pane.drag-over {
    outline: 2px dashed var(--accent);
    outline-offset: -3px;
  }

  .drop-overlay {
    position: absolute;
    inset: 8px;
    border-radius: var(--radius-md);
    background: rgba(79, 70, 229, 0.14);
    border: 2px dashed var(--accent);
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 650;
    font-size: 13.5px;
    color: var(--accent-text);
    pointer-events: none;
    z-index: 20;
    backdrop-filter: blur(2px);
  }

  .attachments-tray {
    padding: 7px 10px;
    border-top: 1px solid var(--border);
    background: var(--bg-app);
    display: flex;
    flex-direction: column;
    gap: 7px;
    max-height: 175px;
    overflow-y: auto;
    flex-shrink: 0;
  }

  .attach-status {
    font-size: 12px;
    color: var(--accent-text);
  }

  .attach-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 8px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 12px;
  }

  .photo-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
  }

  .photo-thumb-wrap {
    position: relative;
    width: 66px;
    height: 66px;
    border-radius: var(--radius-sm);
    overflow: hidden;
    border: 1px solid var(--border);
    background: var(--bg-surface);
    flex-shrink: 0;
  }

  .photo-thumb-btn {
    width: 100%;
    height: 100%;
    display: block;
    padding: 0;
  }

  .photo-thumb {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .thumb-remove {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 18px;
    height: 18px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.72);
    color: #ffffff;
    font-size: 13px;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .thumb-remove:hover {
    background: var(--danger);
  }

  .file-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .file-chip {
    display: inline-flex;
    align-items: center;
    max-width: 100%;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    overflow: hidden;
  }

  .file-download {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 8px;
    font-size: 12px;
    min-width: 0;
    color: var(--text-primary);
  }

  .file-download:hover {
    background: var(--bg-hover);
  }

  .file-name {
    max-width: 155px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 550;
  }

  .file-size {
    font-size: 11px;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .file-remove {
    padding: 4px 7px;
    font-size: 14px;
    color: var(--text-muted);
    border-left: 1px solid var(--border);
  }

  .file-remove:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .lightbox-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(10, 12, 18, 0.78);
    backdrop-filter: blur(3px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 14px;
    z-index: 120;
  }

  .lightbox-card {
    max-width: 96vw;
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    overflow: hidden;
    box-shadow: var(--shadow-md);
  }

  .lightbox-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    font-size: 12.5px;
  }

  .lightbox-title {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .lightbox-actions {
    display: flex;
    gap: 6px;
    flex-shrink: 0;
  }

  .lightbox-img-wrap {
    padding: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: auto;
    background: var(--bg-app);
  }

  .lightbox-img {
    max-width: 100%;
    max-height: 76vh;
    object-fit: contain;
    border-radius: 4px;
  }

  .editor-pane.has-tint {
    background: var(--note-bg);
    color: var(--note-fg);
  }

  .editor-pane.has-tint .title-input,
  .editor-pane.has-tint .tag-input,
  .editor-pane.has-tint .md-textarea,
  .editor-pane.has-tint .md-preview {
    background: transparent;
    color: var(--note-fg);
  }

  .editor-pane.has-tint .title-input::placeholder,
  .editor-pane.has-tint .tag-input::placeholder,
  .editor-pane.has-tint .md-textarea::placeholder {
    color: var(--note-muted);
  }

  .editor-pane.has-tint .head-btn,
  .editor-pane.has-tint .fs-btn,
  .editor-pane.has-tint .fs-val {
    color: var(--note-fg);
  }

  .editor-pane.has-tint .font-size-bar {
    background: rgba(0, 0, 0, 0.08);
    border-color: rgba(0, 0, 0, 0.14);
  }

  .palette-btn.has-color {
    color: var(--accent-text);
  }

  .reset-color-btn {
    font-size: 13px;
  }

  .bell-btn.has-reminder {
    color: var(--pin);
  }

  .bell-btn.ringing,
  .active-reminder-pill.ringing {
    animation: gentle-pulse 1s ease-in-out infinite;
    color: var(--danger);
  }

  .reminder-bar {
    padding: 7px 12px 9px;
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
    background: var(--bg-app);
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
  }

  .reminder-top {
    display: flex;
    gap: 6px;
    align-items: center;
  }

  .reminder-input {
    flex: 1;
    min-width: 0;
    height: 30px;
    padding: 0 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 12.5px;
  }

  .rem-btn {
    height: 30px;
    padding: 0 10px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    font-weight: 600;
    background: var(--accent);
    color: #ffffff;
    flex-shrink: 0;
  }

  .rem-btn:hover {
    background: var(--accent-hover);
  }

  .reminder-presets {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .rem-chip {
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 550;
    background: var(--bg-surface);
    color: var(--text-secondary);
    border: 1px solid var(--border);
  }

  .rem-chip:hover {
    border-color: var(--accent);
    color: var(--accent-text);
  }

  .rem-chip.danger {
    color: var(--danger);
    border-color: var(--danger);
  }

  .reminder-pill-row {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 14px 4px;
    flex-shrink: 0;
  }

  .active-reminder-pill {
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 600;
    background: rgba(217, 119, 6, 0.14);
    color: var(--pin);
  }

  .rem-clear-x {
    width: 18px;
    height: 18px;
    border-radius: 999px;
    font-size: 13px;
    color: var(--text-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .rem-clear-x:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }

  @keyframes gentle-pulse {
    0%, 100% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.45;
      transform: scale(1.06);
    }
  }

  .trash-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 12px;
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 12.5px;
    font-weight: 550;
    border-bottom: 1px solid var(--border);
  }

  .trash-banner-actions {
    display: flex;
    gap: 6px;
  }

  .banner-btn {
    padding: 3px 9px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    font-weight: 600;
    background: var(--bg-surface);
    color: var(--text-primary);
    border: 1px solid var(--border);
  }

  .banner-btn.danger {
    background: var(--danger);
    color: #ffffff;
    border-color: transparent;
  }

  .editor-head {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 12px 6px;
    flex-shrink: 0;
  }

  .note-action-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border);
  }

  .title-input {
    width: 100%;
    min-width: 0;
    border: none;
    background: transparent;
    font-size: calc(var(--note-font-size, 16px) + 4px);
    font-weight: 700;
    letter-spacing: -0.015em;
    color: var(--text-primary);
    padding: 2px 2px;
    user-select: text;
  }

  .title-input::placeholder {
    color: var(--text-muted);
    font-weight: 500;
  }

  .title-input:focus {
    outline: none;
  }

  .head-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }

  .head-btn {
    width: 34px;
    height: 34px;
    border-radius: var(--radius-sm);
    color: var(--text-primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 17px;
    transition: background-color 0.14s ease, color 0.14s ease;
  }

  .head-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .head-btn.pinned {
    color: var(--pin);
  }

  .head-btn.danger:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .font-size-bar {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    flex-shrink: 0;
  }

  .fs-btn {
    min-width: 30px;
    height: 28px;
    padding: 0 6px;
    border-radius: 4px;
    font-size: 12.5px;
    font-weight: 700;
    color: var(--text-primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .fs-btn:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  .fs-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .fs-val {
    min-width: 22px;
    text-align: center;
    font-size: 12px;
    font-weight: 650;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .tags-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
    padding: 3px 14px 8px;
    flex-shrink: 0;
  }

  .tag-chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent-text);
    font-size: 11.5px;
    font-weight: 550;
  }

  .tag-remove {
    font-size: 13px;
    line-height: 1;
    opacity: 0.7;
    padding: 0 1px;
  }

  .tag-remove:hover {
    opacity: 1;
  }

  .tag-input {
    border: none;
    background: transparent;
    font-size: 12px;
    color: var(--text-primary);
    width: 82px;
    padding: 2px 4px;
    border-radius: 4px;
    user-select: text;
  }

  .tag-input::placeholder {
    color: var(--text-muted);
  }

  .tag-input:focus {
    background: var(--bg-subtle);
    outline: none;
    width: 110px;
  }

  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 10px;
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
    background: var(--bg-app);
    flex-shrink: 0;
    flex-wrap: wrap;
  }

  .mode-tabs {
    display: inline-flex;
    background: var(--bg-subtle);
    padding: 2px;
    border-radius: var(--radius-sm);
    gap: 2px;
  }

  .mode-tab {
    padding: 4px 11px;
    font-size: 13px;
    font-weight: 600;
    border-radius: 4px;
    color: var(--text-secondary);
  }

  .mode-tab:hover {
    color: var(--text-primary);
  }

  .mode-tab.active {
    background: var(--bg-surface);
    color: var(--text-primary);
    box-shadow: var(--shadow-sm);
  }

  .fmt-tools {
    display: flex;
    align-items: center;
    gap: 3px;
  }

  .fmt-btn {
    height: 30px;
    min-width: 30px;
    padding: 0 7px;
    border-radius: 5px;
    font-size: 13.5px;
    font-weight: 650;
    color: var(--text-primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .fmt-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .editor-body {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }

  .editor-body.split .md-textarea {
    width: 50%;
    border-right: 1px solid var(--border);
  }

  .editor-body.split .md-preview {
    width: 50%;
  }

  .md-textarea {
    width: 100%;
    height: 100%;
    border: none;
    resize: none;
    padding: 12px 14px;
    background: var(--bg-surface);
    color: var(--text-primary);
    font-family: var(--font-sans);
    font-size: var(--note-font-size, 16px);
    line-height: 1.62;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
    user-select: text;
    overflow-y: auto;
    overflow-x: hidden;
  }

  .md-textarea:focus {
    outline: none;
  }

  .md-textarea::placeholder {
    color: var(--text-muted);
    font-family: var(--font-sans);
  }

  .md-preview {
    width: 100%;
    height: 100%;
    padding: 12px 15px;
    overflow-y: auto;
    background: var(--bg-surface);
  }

  .status-bar {
    height: 28px;
    padding: 0 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11.5px;
    color: var(--text-muted);
    background: var(--bg-app);
    border-top: 1px solid var(--border);
    flex-shrink: 0;
  }

  .status-left,
  .status-right {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
  }

  .status-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--success);
  }

  .status-dot.saving {
    background: var(--pin);
  }

  .shortcut-pill {
    padding: 0 5px;
    border-radius: 4px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    font-size: 10.5px;
    font-family: var(--font-mono);
    color: var(--text-secondary);
  }

  /* Optional AI bar (rendered only when AI is enabled with a saved key) */
  .ai-bar {
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-app);
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
  }

  .ai-actions-row {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }

  .ai-label {
    font-size: 11.5px;
    font-weight: 700;
    color: var(--accent-text);
    margin-right: 2px;
  }

  .ai-chip {
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 550;
    background: var(--bg-surface);
    color: var(--text-secondary);
    border: 1px solid var(--border);
  }

  .ai-chip:hover:not(:disabled),
  .ai-chip.active {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent-text);
  }

  .ai-chip:disabled {
    opacity: 0.5;
    cursor: wait;
  }

  .ai-undo-btn {
    margin-left: auto;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--pin);
  }

  .ai-undo-btn:hover {
    text-decoration: underline;
  }

  .ai-custom-form {
    display: flex;
    gap: 5px;
  }

  .ai-custom-input {
    flex: 1;
    min-width: 0;
    height: 30px;
    padding: 0 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    font-size: 12.5px;
    user-select: text;
  }

  .ai-custom-input:focus {
    border-color: var(--accent);
    outline: none;
  }

  .ai-run-btn {
    height: 30px;
    padding: 0 10px;
    border-radius: var(--radius-sm);
    background: var(--accent);
    color: #ffffff;
    font-size: 12px;
    font-weight: 600;
  }

  .ai-run-btn:disabled {
    opacity: 0.5;
  }

  .ai-status {
    font-size: 12px;
    color: var(--accent-text);
  }

  .ai-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 12px;
  }

  .ai-result-card {
    border-radius: var(--radius-sm);
    border: 1px solid var(--accent);
    background: var(--bg-surface);
    overflow: hidden;
  }

  .ai-result-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 5px 9px;
    background: var(--accent-soft);
    color: var(--accent-text);
    font-size: 12px;
    font-weight: 600;
  }

  .ai-result-head small {
    font-family: var(--font-mono);
    font-weight: 400;
    opacity: 0.85;
  }

  .ai-dismiss {
    font-size: 16px;
    line-height: 1;
    color: inherit;
    padding: 0 3px;
  }

  .ai-result-body {
    max-height: 180px;
    overflow-y: auto;
    padding: 8px 10px;
    font-size: 13px;
  }

  .ai-result-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    padding: 6px 8px;
    border-top: 1px solid var(--border);
    background: var(--bg-app);
  }

  .ai-res-btn {
    padding: 4px 8px;
    border-radius: 5px;
    font-size: 11.5px;
    font-weight: 600;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    color: var(--text-primary);
  }

  .ai-res-btn:hover {
    background: var(--bg-hover);
  }

  .ai-res-btn.primary {
    background: var(--accent);
    border-color: transparent;
    color: #ffffff;
  }

  .ai-res-btn.primary:hover {
    background: var(--accent-hover);
  }
</style>
