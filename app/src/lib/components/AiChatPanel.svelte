<script lang="ts">
  import type { Note } from '$lib/types';
  import { AI_PROVIDERS, type AiChatMessage, type AiSettings } from '$lib/ai/types';
  import { runNotesChat } from '$lib/ai/client';
  import { renderMarkdown } from '$lib/utils/markdown';
  import { openExternalUrl } from '$lib/tauri/panel';

  interface Props {
    settings: AiSettings;
    allNotes: Note[];
    filteredNotes: Note[];
    currentNote: Note | null;
    onClose: () => void;
    onSaveAsNote: (title: string, content: string) => void;
  }

  let {
    settings,
    allNotes,
    filteredNotes,
    currentNote,
    onClose,
    onSaveAsNote
  }: Props = $props();

  type ContextScope = 'filtered' | 'current' | 'custom';

  let scope = $state<ContextScope>('filtered');
  let customSelectedIds = $state<string[]>([]);
  let showPicker = $state(false);

  let messages = $state<AiChatMessage[]>([]);
  let inputText = $state('');
  let loading = $state(false);
  let errorMsg = $state<string | null>(null);
  let copiedIdx = $state<number | null>(null);
  let threadEl = $state<HTMLDivElement | null>(null);

  const secretNotesCount = $derived(allNotes.filter((n) => !n.deleted && n.secret).length);
  const selectableNotes = $derived(allNotes.filter((n) => !n.deleted && !n.secret));
  const filteredSafeNotes = $derived(filteredNotes.filter((n) => !n.deleted && !n.secret));

  const contextNotes = $derived.by(() => {
    if (scope === 'current') {
      return currentNote && !currentNote.deleted && !currentNote.secret ? [currentNote] : [];
    }
    if (scope === 'custom') {
      const idSet = new Set(customSelectedIds);
      return selectableNotes.filter((n) => idSet.has(n.id));
    }
    return filteredSafeNotes;
  });

  const providerLabel = $derived(
    `${AI_PROVIDERS[settings.provider].label} · ${settings.models[settings.provider]}`
  );

  function toggleCustomNote(id: string) {
    if (customSelectedIds.includes(id)) {
      customSelectedIds = customSelectedIds.filter((x) => x !== id);
    } else {
      customSelectedIds = [...customSelectedIds, id];
    }
  }

  function selectScope(next: ContextScope) {
    scope = next;
    showPicker = next === 'custom';
  }

  function scrollToBottom() {
    queueMicrotask(() => {
      if (threadEl) {
        threadEl.scrollTop = threadEl.scrollHeight;
      }
    });
  }

  async function handleSend(e?: Event) {
    e?.preventDefault();
    const question = inputText.trim();
    if (!question || loading) return;

    const historySnapshot = [...messages];
    messages = [...messages, { role: 'user', content: question }];
    inputText = '';
    errorMsg = null;
    loading = true;
    scrollToBottom();

    try {
      const res = await runNotesChat(settings, contextNotes, historySnapshot, question);
      messages = [...messages, { role: 'assistant', content: res.text }];
      scrollToBottom();
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      loading = false;
    }
  }

  function handleInputKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  }

  async function copyMessage(content: string, idx: number) {
    try {
      await navigator.clipboard.writeText(content);
      copiedIdx = idx;
      setTimeout(() => {
        if (copiedIdx === idx) copiedIdx = null;
      }, 2000);
    } catch {
      // ignore
    }
  }

  function handleMarkdownClick(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest('a');
    if (anchor && anchor.href) {
      e.preventDefault();
      openExternalUrl(anchor.href).catch(() => {});
    }
  }
</script>

<section class="chat-panel" aria-label="AI chat nad poznámkami">
  <div class="chat-head">
    <div class="head-left">
      <span class="spark">✦</span>
      <div>
        <h2>AI Chat nad poznámkami</h2>
        <span class="model-tag">{providerLabel}</span>
      </div>
    </div>
    <div class="head-actions">
      {#if messages.length > 0}
        <button
          type="button"
          class="small-btn"
          onclick={() => {
            messages = [];
            errorMsg = null;
          }}
          title="Vyčistiť konverzáciu"
        >
          Nový
        </button>
      {/if}
      <button type="button" class="close-btn" onclick={onClose} title="Zavrieť AI chat">
        ×
      </button>
    </div>
  </div>

  <div class="context-bar">
    <div class="scope-tabs">
      <button
        type="button"
        class="scope-pill"
        class:active={scope === 'filtered'}
        onclick={() => selectScope('filtered')}
      >
        Nájdené ({filteredSafeNotes.length})
      </button>
      <button
        type="button"
        class="scope-pill"
        class:active={scope === 'current'}
        disabled={!currentNote || currentNote.deleted || Boolean(currentNote.secret)}
        onclick={() => selectScope('current')}
      >
        Aktuálna
      </button>
      <button
        type="button"
        class="scope-pill"
        class:active={scope === 'custom'}
        onclick={() => selectScope('custom')}
      >
        Vybrať ({customSelectedIds.filter((id) => selectableNotes.some((n) => n.id === id)).length})
      </button>
    </div>
    <span class="context-summary">
      Kontext: {contextNotes.length} pozn.{secretNotesCount > 0 ? ` · ${secretNotesCount} tajných mimo AI` : ''}
    </span>
  </div>

  {#if scope === 'custom' && showPicker}
    <div class="note-picker">
      {#if selectableNotes.length === 0}
        <p class="picker-empty">Žiadne dostupné poznámky (tajné sú skryté pred AI).</p>
      {:else}
        {#each selectableNotes as note (note.id)}
          <label class="picker-row">
            <input
              type="checkbox"
              checked={customSelectedIds.includes(note.id)}
              onchange={() => toggleCustomNote(note.id)}
            />
            <span class="picker-title">{note.title.trim() || 'Bez názvu'}</span>
          </label>
        {/each}
      {/if}
    </div>
  {/if}

  <div class="messages" bind:this={threadEl}>
    {#if messages.length === 0}
      <div class="welcome-chat">
        <p class="welcome-title">Spýtaj sa na svoje poznámky</p>
        <p class="welcome-sub">
          AI pracuje s vybraným kontextom ({contextNotes.length} pozn.). Napríklad:
        </p>
        <div class="quick-prompts">
          <button
            type="button"
            class="quick-chip"
            onclick={() => {
              inputText = 'Zhrň hlavné body a otvorené úlohy z týchto poznámok.';
              void handleSend();
            }}
          >
            Zhrň hlavné body a úlohy
          </button>
          <button
            type="button"
            class="quick-chip"
            onclick={() => {
              inputText = 'Aké sú najdôležitejšie témy a súvislosti medzi poznámkami?';
              void handleSend();
            }}
          >
            Nájdi súvislosti medzi poznámkami
          </button>
        </div>
      </div>
    {:else}
      {#each messages as msg, i (i)}
        <div class="msg" class:user={msg.role === 'user'} class:assistant={msg.role === 'assistant'}>
          {#if msg.role === 'user'}
            <div class="msg-bubble user-bubble">{msg.content}</div>
          {:else}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="msg-bubble ai-bubble markdown-body" onclick={handleMarkdownClick}>
              {@html renderMarkdown(msg.content)}
            </div>
            <div class="msg-actions">
              <button
                type="button"
                class="msg-act"
                onclick={() => copyMessage(msg.content, i)}
              >
                {copiedIdx === i ? 'Skopírované ✓' : 'Kopírovať'}
              </button>
              <button
                type="button"
                class="msg-act"
                onclick={() => onSaveAsNote('AI zhrnutie', msg.content)}
              >
                + Uložiť ako poznámku
              </button>
            </div>
          {/if}
        </div>
      {/each}

      {#if loading}
        <div class="msg assistant">
          <div class="msg-bubble ai-bubble thinking">Premýšľam…</div>
        </div>
      {/if}
    {/if}

    {#if errorMsg}
      <p class="chat-error" role="alert">{errorMsg}</p>
    {/if}
  </div>

  <form class="chat-input-bar" onsubmit={handleSend}>
    <textarea
      class="chat-input"
      rows="2"
      placeholder="Polož otázku nad poznámkami… (Enter odošle)"
      bind:value={inputText}
      disabled={loading}
      onkeydown={handleInputKeydown}
    ></textarea>
    <button
      type="submit"
      class="send-btn"
      disabled={loading || !inputText.trim()}
      title="Odoslať"
    >
      →
    </button>
  </form>
</section>

<style>
  .chat-panel {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--bg-surface);
  }

  .chat-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 9px 10px 9px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-app);
    flex-shrink: 0;
  }

  .head-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .spark {
    color: var(--accent);
    font-size: 16px;
    line-height: 1;
  }

  .chat-head h2 {
    margin: 0;
    font-size: 13.5px;
    font-weight: 650;
    line-height: 1.25;
  }

  .model-tag {
    display: block;
    font-size: 11px;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .head-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .small-btn {
    padding: 3px 8px;
    border-radius: var(--radius-sm);
    font-size: 11.5px;
    font-weight: 550;
    background: var(--bg-subtle);
    color: var(--text-secondary);
  }

  .small-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .close-btn {
    width: 26px;
    height: 26px;
    border-radius: var(--radius-sm);
    font-size: 18px;
    color: var(--text-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .close-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .context-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 7px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-surface);
    flex-shrink: 0;
    flex-wrap: wrap;
  }

  .scope-tabs {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .scope-pill {
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 550;
    background: var(--bg-subtle);
    color: var(--text-secondary);
    border: 1px solid transparent;
  }

  .scope-pill.active {
    background: var(--accent-soft);
    color: var(--accent-text);
    border-color: var(--accent);
  }

  .scope-pill:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .context-summary {
    font-size: 11px;
    color: var(--text-muted);
  }

  .note-picker {
    max-height: 135px;
    overflow-y: auto;
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-app);
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex-shrink: 0;
  }

  .picker-row {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 12.5px;
    cursor: pointer;
    padding: 2px 0;
  }

  .picker-row input {
    accent-color: var(--accent);
  }

  .picker-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .picker-empty {
    margin: 4px 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .messages {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .welcome-chat {
    margin: auto 0;
    text-align: center;
    padding: 16px 10px;
  }

  .welcome-title {
    margin: 0 0 4px;
    font-weight: 650;
    font-size: 14px;
  }

  .welcome-sub {
    margin: 0 0 12px;
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .quick-prompts {
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-items: center;
  }

  .quick-chip {
    padding: 6px 11px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    font-size: 12px;
    color: var(--text-primary);
  }

  .quick-chip:hover {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent-text);
  }

  .msg {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .msg.user {
    align-items: flex-end;
  }

  .msg.assistant {
    align-items: flex-start;
  }

  .msg-bubble {
    max-width: 92%;
    padding: 8px 11px;
    border-radius: var(--radius-md);
    font-size: 13px;
    line-height: 1.5;
    user-select: text;
  }

  .user-bubble {
    background: var(--accent);
    color: #ffffff;
    white-space: pre-wrap;
  }

  .ai-bubble {
    background: var(--bg-app);
    border: 1px solid var(--border);
    color: var(--text-primary);
  }

  .thinking {
    color: var(--text-muted);
    font-style: italic;
  }

  .msg-actions {
    display: flex;
    gap: 8px;
    padding-left: 2px;
  }

  .msg-act {
    font-size: 11px;
    color: var(--text-muted);
  }

  .msg-act:hover {
    color: var(--accent-text);
  }

  .chat-error {
    margin: 0;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 12px;
  }

  .chat-input-bar {
    display: flex;
    align-items: flex-end;
    gap: 6px;
    padding: 8px 10px;
    border-top: 1px solid var(--border);
    background: var(--bg-app);
    flex-shrink: 0;
  }

  .chat-input {
    flex: 1;
    min-width: 0;
    resize: none;
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    font-size: 13px;
    line-height: 1.4;
    user-select: text;
  }

  .chat-input:focus {
    border-color: var(--accent);
    outline: none;
  }

  .send-btn {
    width: 34px;
    height: 34px;
    border-radius: var(--radius-sm);
    background: var(--accent);
    color: #ffffff;
    font-size: 16px;
    font-weight: 700;
    flex-shrink: 0;
  }

  .send-btn:hover:not(:disabled) {
    background: var(--accent-hover);
  }

  .send-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
