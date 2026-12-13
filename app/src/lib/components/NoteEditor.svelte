<script lang="ts">
  import type { EditorViewMode, Note, NoteColor } from '$lib/types';
  import type { AiNoteAction } from '$lib/ai/types';
  import { normalizeTag } from '$lib/storage/notesDb';
  import {
    countWords,
    renderMarkdown,
    toggleCheckboxInMarkdown
  } from '$lib/utils/markdown';
  import { openExternalUrl } from '$lib/tauri/panel';

  const NOTE_COLORS: Array<{ id: NoteColor; label: string; swatch: string }> = [
    { id: 'default', label: 'Predvolená', swatch: 'var(--bg-surface)' },
    { id: 'yellow', label: 'Žltá', swatch: '#facc15' },
    { id: 'orange', label: 'Oranžová', swatch: '#fb923c' },
    { id: 'pink', label: 'Ružová', swatch: '#f472b6' },
    { id: 'purple', label: 'Fialová', swatch: '#c084fc' },
    { id: 'blue', label: 'Modrá', swatch: '#38bdf8' },
    { id: 'green', label: 'Zelená', swatch: '#4ade80' },
    { id: 'gray', label: 'Sivá', swatch: '#94a3b8' }
  ];

  interface Props {
    note: Note;
    mode: EditorViewMode;
    canSplit: boolean;
    availableTags: string[];
    saveStatus: 'saved' | 'saving';
    syncBadge: string;
    shortcutHint: string | null;
    aiActive: boolean;
    onRunAiAction: (
      action: AiNoteAction,
      customInstruction?: string
    ) => Promise<{ text: string; model: string }>;
    onCreateNoteFromAi: (title: string, content: string) => void;
    onUpdateTitle: (title: string) => void;
    onUpdateContent: (content: string) => void;
    onUpdateTags: (tags: string[]) => void;
    onUpdateColor: (color: NoteColor) => void;
    onModeChange: (mode: EditorViewMode) => void;
    onTogglePin: () => void;
    onDelete: () => void;
    onRestore: () => void;
    onPermanentDelete: () => void;
  }

  let {
    note,
    mode,
    canSplit,
    availableTags,
    saveStatus,
    syncBadge,
    shortcutHint,
    aiActive,
    onRunAiAction,
    onCreateNoteFromAi,
    onUpdateTitle,
    onUpdateContent,
    onUpdateTags,
    onUpdateColor,
    onModeChange,
    onTogglePin,
    onDelete,
    onRestore,
    onPermanentDelete
  }: Props = $props();

  let tagDraft = $state('');
  let textareaEl = $state<HTMLTextAreaElement | null>(null);
  let showColorPicker = $state(false);

  const noteTintClass = $derived(
    note.color && note.color !== 'default' ? `note-tint-${note.color}` : ''
  );
  const currentSwatch = $derived(
    NOTE_COLORS.find((c) => c.id === (note.color ?? 'default'))?.swatch ?? 'var(--bg-surface)'
  );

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
      showColorPicker = false;
      previousContentForUndo = null;
    }
  });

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

<section class="editor-pane {noteTintClass}" class:has-tint={Boolean(noteTintClass)}>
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
    <input
      type="text"
      class="title-input"
      placeholder="Názov poznámky…"
      value={note.title}
      disabled={note.deleted}
      oninput={(e) => onUpdateTitle(e.currentTarget.value)}
    />

    <div class="head-actions">
      {#if !note.deleted}
        <button
          type="button"
          class="head-btn color-trigger"
          class:active={showColorPicker}
          onclick={() => (showColorPicker = !showColorPicker)}
          title="Farba pozadia poznámky"
        >
          <span class="color-dot-preview" style="background: {currentSwatch}"></span>
        </button>
        <button
          class="head-btn"
          class:pinned={note.pinned}
          onclick={onTogglePin}
          title={note.pinned ? 'Odopnúť poznámku' : 'Pripnúť navrch'}
        >
          ★
        </button>
        <button class="head-btn danger" onclick={onDelete} title="Presunúť do koša">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
          </svg>
        </button>
      {/if}
    </div>
  </div>

  {#if showColorPicker && !note.deleted}
    <div class="color-picker-row" role="group" aria-label="Farba pozadia poznámky">
      {#each NOTE_COLORS as c (c.id)}
        <button
          type="button"
          class="color-swatch"
          class:selected={(note.color ?? 'default') === c.id}
          class:is-default={c.id === 'default'}
          style="--swatch: {c.swatch}"
          title={c.label}
          onclick={() => {
            onUpdateColor(c.id);
            showColorPicker = false;
          }}
        >
          {#if c.id === 'default'}×{/if}
        </button>
      {/each}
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
        placeholder="Píš v Markdowne…"
        value={note.content}
        disabled={note.deleted}
        oninput={(e) => onUpdateContent(e.currentTarget.value)}
        onkeydown={handleEditorKeydown}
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
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--bg-surface);
    transition: background-color 0.16s ease;
  }

  .editor-pane.has-tint {
    background: var(--note-bg);
  }

  .editor-pane.has-tint .md-textarea,
  .editor-pane.has-tint .md-preview {
    background: transparent;
  }

  .color-dot-preview {
    width: 14px;
    height: 14px;
    border-radius: 999px;
    border: 1.5px solid var(--border-strong);
    display: inline-block;
  }

  .head-btn.active {
    background: var(--bg-hover);
  }

  .color-picker-row {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 4px 14px 8px;
    flex-wrap: wrap;
    flex-shrink: 0;
  }

  .color-swatch {
    width: 22px;
    height: 22px;
    border-radius: 999px;
    background: var(--swatch);
    border: 1.5px solid rgba(15, 23, 42, 0.22);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 13px;
    line-height: 1;
    color: var(--text-muted);
    transition: transform 0.12s ease, box-shadow 0.12s ease;
  }

  .color-swatch:hover {
    transform: scale(1.12);
  }

  .color-swatch.selected {
    box-shadow: 0 0 0 2px var(--bg-surface), 0 0 0 4px var(--accent);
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
    align-items: center;
    gap: 6px;
    padding: 10px 10px 4px 14px;
    flex-shrink: 0;
  }

  .title-input {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    font-size: 17px;
    font-weight: 650;
    letter-spacing: -0.01em;
    color: var(--text-primary);
    padding: 2px 0;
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
    gap: 2px;
    flex-shrink: 0;
  }

  .head-btn {
    width: 28px;
    height: 28px;
    border-radius: var(--radius-sm);
    color: var(--text-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 14px;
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
    padding: 3px 9px;
    font-size: 12px;
    font-weight: 550;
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
    gap: 2px;
  }

  .fmt-btn {
    height: 24px;
    min-width: 24px;
    padding: 0 5px;
    border-radius: 4px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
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
    font-family: var(--font-mono);
    font-size: 13.5px;
    line-height: 1.65;
    user-select: text;
    overflow-y: auto;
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
