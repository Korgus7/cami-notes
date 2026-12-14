<script lang="ts">
  import type { Note, SyncStatus, VaultMeta } from '$lib/types';
  import { extractPreviewSnippet, formatRelativeTime } from '$lib/utils/markdown';
  import { getCustomNoteStyle } from '$lib/utils/colors';
  import { isAudioAttachment } from '$lib/utils/attachments';
  import { formatReminderTime } from '$lib/utils/reminders';

  interface TagCount {
    tag: string;
    count: number;
  }

  interface Props {
    notes: Note[];
    selectedId: string | null;
    searchQuery: string;
    selectedTag: string | null;
    showTrash: boolean;
    trashCount: number;
    allTags: TagCount[];
    searchInputEl?: HTMLInputElement | null;
    vaultMode: VaultMeta['mode'];
    username: string | null;
    syncStatus: SyncStatus;
    dirtyCount: number;
    ringingIds: string[];
    onOpenAccount: () => void;
    onSearchChange: (value: string) => void;
    onSelectTag: (tag: string | null) => void;
    onToggleTrash: (trash: boolean) => void;
    onSelectNote: (id: string) => void;
    onTogglePin: (id: string) => void;
    onDeleteNote: (id: string) => void;
    onRestoreNote: (id: string) => void;
    onPermanentDelete: (id: string) => void;
    onEmptyTrash: () => void;
    onReorderNote: (draggedId: string, targetId: string, position: 'before' | 'after') => void;
    onNewNote: () => void;
  }

  let {
    notes,
    selectedId,
    searchQuery,
    selectedTag,
    showTrash,
    trashCount,
    allTags,
    searchInputEl = $bindable(null),
    vaultMode,
    username,
    syncStatus,
    dirtyCount,
    ringingIds,
    onOpenAccount,
    onSearchChange,
    onSelectTag,
    onToggleTrash,
    onSelectNote,
    onTogglePin,
    onDeleteNote,
    onRestoreNote,
    onPermanentDelete,
    onEmptyTrash,
    onReorderNote,
    onNewNote
  }: Props = $props();

  let confirmEmptyTrash = $state(false);
  let scrollEl = $state<HTMLDivElement | null>(null);
  let draggingId = $state<string | null>(null);
  let dropTargetId = $state<string | null>(null);
  let dropPosition = $state<'before' | 'after'>('before');
  let activePointerId: number | null = null;

  const canReorder = $derived(!showTrash && !searchQuery.trim() && notes.length > 1);

  $effect(() => {
    if (!showTrash || notes.length === 0) {
      confirmEmptyTrash = false;
    }
  });

  function updateDropTargetFromY(clientY: number) {
    if (!scrollEl || !draggingId) return;
    const items = scrollEl.querySelectorAll<HTMLLIElement>('li.note-item[data-note-id]');
    if (items.length === 0) return;

    let bestId: string | null = null;
    let bestPos: 'before' | 'after' = 'before';

    for (let i = 0; i < items.length; i++) {
      const el = items[i];
      const rect = el.getBoundingClientRect();
      const id = el.dataset.noteId ?? null;
      if (!id) continue;

      if (i === 0 && clientY < rect.top) {
        bestId = id;
        bestPos = 'before';
        break;
      }
      if (clientY >= rect.top && clientY <= rect.bottom) {
        bestId = id;
        bestPos = clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        break;
      }
      if (i === items.length - 1 && clientY > rect.bottom) {
        bestId = id;
        bestPos = 'after';
      }
    }

    if (bestId) {
      dropTargetId = bestId;
      dropPosition = bestPos;
    }

    // Gentle auto-scroll near top/bottom edge while dragging
    const scRect = scrollEl.getBoundingClientRect();
    if (clientY < scRect.top + 44) {
      scrollEl.scrollTop -= 10;
    } else if (clientY > scRect.bottom - 44) {
      scrollEl.scrollTop += 10;
    }
  }

  function handleGripPointerDown(e: PointerEvent, noteId: string) {
    if (!canReorder) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    activePointerId = e.pointerId;
    draggingId = noteId;
    dropTargetId = noteId;
    dropPosition = 'before';
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignore if pointer capture is unavailable
    }
  }

  function handleGripPointerMove(e: PointerEvent) {
    if (!draggingId || e.pointerId !== activePointerId) return;
    e.preventDefault();
    updateDropTargetFromY(e.clientY);
  }

  function finishDrag(e: PointerEvent, commit: boolean) {
    if (!draggingId || e.pointerId !== activePointerId) return;
    e.preventDefault();
    e.stopPropagation();

    const fromId = draggingId;
    const toId = dropTargetId;
    const pos = dropPosition;

    draggingId = null;
    dropTargetId = null;
    activePointerId = null;

    try {
      const target = e.currentTarget as HTMLElement;
      if (target.hasPointerCapture(e.pointerId)) {
        target.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    if (commit && toId && fromId !== toId) {
      onReorderNote(fromId, toId, pos);
    }
  }
</script>

<aside class="list-pane">
  <div class="search-wrap">
    <svg class="search-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.35-4.35" />
    </svg>
    <input
      bind:this={searchInputEl}
      type="text"
      class="search-input"
      placeholder="Hľadať poznámky alebo #štítky… (Ctrl+K)"
      value={searchQuery}
      oninput={(e) => onSearchChange(e.currentTarget.value)}
    />
    {#if searchQuery}
      <button class="clear-search" onclick={() => onSearchChange('')} title="Vymazať vyhľadávanie">
        ×
      </button>
    {/if}
  </div>

  {#if allTags.length > 0 || trashCount > 0 || showTrash}
    <div class="tag-strip" role="tablist" aria-label="Filter štítkov">
      <button
        class="tag-pill"
        class:active={!showTrash && selectedTag === null}
        onclick={() => {
          onToggleTrash(false);
          onSelectTag(null);
        }}
      >
        Všetky
      </button>

      {#each allTags as { tag, count } (tag)}
        <button
          class="tag-pill"
          class:active={!showTrash && selectedTag === tag}
          onclick={() => {
            onToggleTrash(false);
            onSelectTag(selectedTag === tag ? null : tag);
          }}
        >
          #{tag}
          <span class="tag-count">{count}</span>
        </button>
      {/each}

      {#if trashCount > 0 || showTrash}
        <button
          class="tag-pill trash-pill"
          class:active={showTrash}
          onclick={() => {
            onSelectTag(null);
            onToggleTrash(!showTrash);
          }}
        >
          Kôš
          <span class="tag-count">{trashCount}</span>
        </button>
      {/if}
    </div>
  {/if}

  {#if showTrash && notes.length > 0}
    <div class="trash-bar">
      {#if !confirmEmptyTrash}
        <span class="trash-bar-info">V koši: {notes.length}</span>
        <button
          type="button"
          class="trash-empty-btn"
          onclick={() => (confirmEmptyTrash = true)}
        >
          Vyprázdniť kôš
        </button>
      {:else}
        <span class="trash-bar-info">Natrvalo zmazať všetko?</span>
        <div class="trash-confirm-btns">
          <button
            type="button"
            class="trash-cancel-btn"
            onclick={() => (confirmEmptyTrash = false)}
          >
            Zrušiť
          </button>
          <button
            type="button"
            class="trash-confirm-btn"
            onclick={() => {
              confirmEmptyTrash = false;
              onEmptyTrash();
            }}
          >
            Vymazať
          </button>
        </div>
      {/if}
    </div>
  {/if}

  <div class="notes-scroll" bind:this={scrollEl}>
    {#if notes.length === 0}
      <div class="empty-state">
        {#if showTrash}
          <p class="empty-title">Kôš je prázdny</p>
          <p class="empty-sub">Zmazané poznámky sa objavia tu.</p>
        {:else if searchQuery || selectedTag}
          <p class="empty-title">Žiadne výsledky</p>
          <p class="empty-sub">Skús upraviť hľadaný výraz alebo filter štítkov.</p>
          <button
            class="empty-btn"
            onclick={() => {
              onSearchChange('');
              onSelectTag(null);
            }}
          >
            Zrušiť filtre
          </button>
        {:else}
          <p class="empty-title">Zatiaľ žiadne poznámky</p>
          <p class="empty-sub">Vytvor si prvú poznámku skratkou Ctrl + N.</p>
          <button class="empty-btn" onclick={onNewNote}>+ Nová poznámka</button>
        {/if}
      </div>
    {:else}
      <ul class="note-list">
        {#each notes as note (note.id)}
          {@const snippet = extractPreviewSnippet(note.content)}
          {@const customStyle = getCustomNoteStyle(note.color)}
          {@const isRinging = ringingIds.includes(note.id)}
          <li
            class="note-item"
            data-note-id={note.id}
            class:has-tint={Boolean(customStyle)}
            class:ringing={isRinging}
            class:selected={selectedId === note.id}
            class:dragging={draggingId === note.id}
            class:drop-before={draggingId !== null && draggingId !== note.id && dropTargetId === note.id && dropPosition === 'before'}
            class:drop-after={draggingId !== null && draggingId !== note.id && dropTargetId === note.id && dropPosition === 'after'}
            style={customStyle}
          >
            <div
              class="note-card"
              class:with-grip={canReorder}
              role="button"
              tabindex="0"
              onclick={() => {
                if (!draggingId) onSelectNote(note.id);
              }}
              onkeydown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectNote(note.id);
                }
              }}
            >
              {#if canReorder}
                <button
                  type="button"
                  class="drag-handle"
                  title="Potiahni pre zmenu poradia"
                  aria-label="Zmeniť poradie poznámky"
                  onclick={(e) => e.stopPropagation()}
                  onpointerdown={(e) => handleGripPointerDown(e, note.id)}
                  onpointermove={handleGripPointerMove}
                  onpointerup={(e) => finishDrag(e, true)}
                  onpointercancel={(e) => finishDrag(e, false)}
                >
                  <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
                    <circle cx="5.5" cy="3.5" r="1.25" />
                    <circle cx="10.5" cy="3.5" r="1.25" />
                    <circle cx="5.5" cy="8" r="1.25" />
                    <circle cx="10.5" cy="8" r="1.25" />
                    <circle cx="5.5" cy="12.5" r="1.25" />
                    <circle cx="10.5" cy="12.5" r="1.25" />
                  </svg>
                </button>
              {/if}
              <div class="note-card-main">
              <div class="note-header">
                <span class="note-title">
                  {note.title.trim() || 'Bez názvu'}
                </span>

                <div class="note-header-right">
                  <span class="note-time">{formatRelativeTime(note.updated_at)}</span>
                  <div class="card-actions">
                    {#if !note.deleted}
                      <button
                        type="button"
                        class="mini-action"
                        class:pinned={note.pinned}
                        onclick={(e) => {
                          e.stopPropagation();
                          onTogglePin(note.id);
                        }}
                        title={note.pinned ? 'Odopnúť poznámku' : 'Pripnúť navrch'}
                        aria-label={note.pinned ? 'Odopnúť poznámku' : 'Pripnúť navrch'}
                      >
                        <svg viewBox="0 0 24 24" width="14" height="14" fill={note.pinned ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                          <polygon points="12 2.5 15.1 8.6 21.8 9.6 16.9 14.3 18.1 21 12 17.8 5.9 21 7.1 14.3 2.2 9.6 8.9 8.6 12 2.5" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        class="mini-action danger"
                        onclick={(e) => {
                          e.stopPropagation();
                          onDeleteNote(note.id);
                        }}
                        title="Presunúť do koša"
                        aria-label="Presunúť do koša"
                      >
                        ✕
                      </button>
                    {:else}
                      <button
                        type="button"
                        class="mini-action"
                        onclick={(e) => {
                          e.stopPropagation();
                          onRestoreNote(note.id);
                        }}
                        title="Obnoviť poznámku"
                        aria-label="Obnoviť poznámku"
                      >
                        ↺
                      </button>
                      <button
                        type="button"
                        class="mini-action danger"
                        onclick={(e) => {
                          e.stopPropagation();
                          onPermanentDelete(note.id);
                        }}
                        title="Odstrániť natrvalo"
                        aria-label="Odstrániť natrvalo"
                      >
                        ✕
                      </button>
                    {/if}
                  </div>
                </div>
              </div>

              {#if snippet}
                <p class="note-snippet">{snippet}</p>
              {:else}
                <p class="note-snippet empty">Prázdna poznámka…</p>
              {/if}

              {#if note.tags.length > 0 || (note.attachments && note.attachments.length > 0) || note.reminder_at}
                <div class="card-tags">
                  {#if note.reminder_at && !note.deleted}
                    <span class="mini-tag reminder-tag" class:ringing-tag={isRinging}>
                      <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true">
                        <path d="M12 2a2 2 0 0 0-2 2v.29A6.99 6.99 0 0 0 5 11v4.29l-1.71 1.7A1 1 0 0 0 4 19h16a1 1 0 0 0 .71-1.71L19 15.29V11a6.99 6.99 0 0 0-5-6.71V4a2 2 0 0 0-2-2Zm-2.5 18a2.5 2.5 0 0 0 5 0h-5Z" />
                      </svg>
                      <span>{formatReminderTime(note.reminder_at)}</span>
                    </span>
                  {/if}
                  {#if note.attachments && note.attachments.length > 0}
                    {@const audioCount = note.attachments.filter(isAudioAttachment).length}
                    {@const otherCount = note.attachments.length - audioCount}
                    {#if audioCount > 0}
                      <span class="mini-tag attach-tag" title="Hlasové poznámky">
                        <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true">
                          <path d="M12 2a3.5 3.5 0 0 0-3.5 3.5v6a3.5 3.5 0 1 0 7 0v-6A3.5 3.5 0 0 0 12 2Z" />
                          <path d="M6.5 11.5a1 1 0 1 0-2 0 7.5 7.5 0 0 0 6.5 7.43V21H8.5a1 1 0 1 0 0 2h7a1 1 0 1 0 0-2H13v-2.07a7.5 7.5 0 0 0 6.5-7.43 1 1 0 1 0-2 0 5.5 5.5 0 1 1-11 0Z" />
                        </svg>
                        <span>{audioCount}</span>
                      </span>
                    {/if}
                    {#if otherCount > 0}
                      <span class="mini-tag attach-tag" title="Počet príloh">
                        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                          <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                        </svg>
                        <span>{otherCount}</span>
                      </span>
                    {/if}
                  {/if}
                  {#each note.tags as tag (tag)}
                    <button
                      type="button"
                      class="mini-tag"
                      onclick={(e) => {
                        e.stopPropagation();
                        onToggleTrash(false);
                        onSelectTag(selectedTag === tag ? null : tag);
                      }}
                    >
                      #{tag}
                    </button>
                  {/each}
                </div>
              {/if}
              </div>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </div>

  <button type="button" class="conn-bar" onclick={onOpenAccount} title="Klikni pre detail pripojenia a synchronizácie">
    <span
      class="conn-dot"
      class:ok={vaultMode === 'synced' && syncStatus.state === 'synced' && dirtyCount === 0}
      class:warn={vaultMode === 'none' || vaultMode === 'local' || syncStatus.state === 'offline' || syncStatus.state === 'syncing' || dirtyCount > 0}
      class:err={vaultMode === 'synced' && syncStatus.state === 'error'}
    ></span>
    <span class="conn-text">
      {#if vaultMode === 'none'}
        Nepripojené (len lokálne) – prihlásiť sa
      {:else if vaultMode === 'local'}
        Lokálny E2EE trezor (bez servera)
      {:else if syncStatus.state === 'error'}
        @{username} · {syncStatus.message}
      {:else if syncStatus.state === 'offline'}
        @{username} · Offline ({dirtyCount} čaká)
      {:else if syncStatus.state === 'syncing'}
        @{username} · Synchronizujem…
      {:else if dirtyCount > 0}
        @{username} · Odosielam ({dirtyCount})…
      {:else}
        @{username} · Pripojené a synchronizované
      {/if}
    </span>
  </button>
</aside>

<style>
  .list-pane {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--bg-app);
  }

  .search-wrap {
    position: relative;
    padding: 10px 10px 6px;
    flex-shrink: 0;
  }

  .search-icon {
    position: absolute;
    left: 20px;
    top: 50%;
    transform: translateY(-38%);
    color: var(--text-muted);
    pointer-events: none;
  }

  .search-input {
    width: 100%;
    height: 34px;
    padding: 0 28px 0 32px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    font-size: 13px;
    color: var(--text-primary);
    transition: border-color 0.15s ease;
  }

  .search-input::placeholder {
    color: var(--text-muted);
  }

  .search-input:focus {
    border-color: var(--accent);
    outline: none;
  }

  .clear-search {
    position: absolute;
    right: 16px;
    top: 50%;
    transform: translateY(-42%);
    width: 20px;
    height: 20px;
    border-radius: 999px;
    color: var(--text-muted);
    font-size: 16px;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .clear-search:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .tag-strip {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px 8px;
    overflow-x: auto;
    flex-shrink: 0;
    border-bottom: 1px solid var(--border);
    scrollbar-width: none;
  }

  .tag-strip::-webkit-scrollbar {
    display: none;
  }

  .tag-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
    background: var(--bg-subtle);
    color: var(--text-secondary);
    border: 1px solid transparent;
    transition: background-color 0.14s ease, color 0.14s ease, border-color 0.14s ease;
  }

  .tag-pill:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .tag-pill.active {
    background: var(--accent-soft);
    color: var(--accent-text);
    border-color: var(--accent);
  }

  .trash-pill.active {
    background: var(--danger-soft);
    color: var(--danger);
    border-color: var(--danger);
  }

  .trash-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 12px;
    background: var(--danger-soft);
    border-bottom: 1px solid var(--border);
    font-size: 12px;
    flex-shrink: 0;
  }

  .trash-bar-info {
    color: var(--danger);
    font-weight: 600;
  }

  .trash-confirm-btns {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .trash-empty-btn,
  .trash-cancel-btn,
  .trash-confirm-btn {
    padding: 4px 9px;
    border-radius: 5px;
    font-size: 12px;
    font-weight: 600;
  }

  .trash-empty-btn,
  .trash-confirm-btn {
    background: var(--danger);
    color: #ffffff;
  }

  .trash-cancel-btn {
    background: var(--bg-surface);
    color: var(--text-primary);
    border: 1px solid var(--border);
  }

  .tag-count {
    font-size: 11px;
    opacity: 0.75;
  }

  .notes-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0;
  }

  .note-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0;
  }

  .note-item {
    position: relative;
    border-radius: 0;
    border: none;
    border-bottom: 1px solid var(--border);
    background: var(--bg-surface);
    transition: background-color 0.14s ease;
  }

  .note-item.has-tint {
    background: var(--note-bg);
    border-bottom-color: var(--note-border);
    color: var(--note-fg);
  }

  .note-item.has-tint .note-title {
    color: var(--note-fg);
  }

  .note-item.has-tint .note-snippet {
    color: var(--note-secondary);
  }

  .note-item.has-tint .note-time {
    color: var(--note-muted);
  }

  .note-item.has-tint .mini-action {
    color: var(--note-fg);
    background: var(--bg-subtle);
  }

  .note-item.has-tint .mini-action:hover {
    background: var(--bg-hover);
  }

  .note-item:hover {
    filter: brightness(0.98);
  }

  .note-item.selected {
    background: var(--bg-active);
    box-shadow: inset 3px 0 0 var(--accent);
  }

  .note-item.has-tint.selected {
    background: var(--note-bg);
    box-shadow: inset 4px 0 0 var(--accent);
  }

  .note-item.ringing {
    box-shadow: inset 4px 0 0 var(--danger) !important;
    animation: card-blink 1.1s ease-in-out infinite;
  }

  .reminder-tag {
    background: var(--bg-subtle);
    color: var(--pin);
    font-weight: 600;
  }

  .reminder-tag.ringing-tag {
    background: var(--danger);
    color: #ffffff;
  }

  @keyframes card-blink {
    0%, 100% {
      box-shadow: 0 0 0 2px rgba(220, 38, 38, 0.65);
    }
    50% {
      box-shadow: 0 0 0 4px rgba(245, 158, 11, 0.25);
    }
  }

  .note-item.dragging {
    opacity: 0.42;
  }

  .note-item.drop-before::before,
  .note-item.drop-after::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    height: 3px;
    background: var(--accent);
    z-index: 3;
    pointer-events: none;
  }

  .note-item.drop-before::before {
    top: -1px;
  }

  .note-item.drop-after::after {
    bottom: -1px;
  }

  .note-card {
    padding: 11px 12px;
    cursor: pointer;
    border-radius: 0;
  }

  .note-card.with-grip {
    display: flex;
    align-items: stretch;
    gap: 6px;
    padding-left: 4px;
  }

  .note-card-main {
    flex: 1;
    min-width: 0;
  }

  .drag-handle {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    flex-shrink: 0;
    color: inherit;
    opacity: 0.4;
    cursor: grab;
    touch-action: none;
    user-select: none;
    transition: opacity 0.14s ease;
  }

  .drag-handle:hover,
  .note-item.dragging .drag-handle {
    opacity: 0.92;
  }

  .drag-handle:active {
    cursor: grabbing;
  }

  .note-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 4px;
  }

  .note-header-right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .note-title {
    font-size: var(--note-font-size, 15px);
    font-weight: 650;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .note-time {
    font-size: 11.5px;
    color: var(--text-muted);
    white-space: nowrap;
    flex-shrink: 0;
  }

  .note-snippet {
    margin: 0;
    font-size: calc(var(--note-font-size, 16px) - 2px);
    line-height: 1.45;
    color: var(--text-secondary);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .note-snippet.empty {
    color: var(--text-muted);
    font-style: italic;
  }

  .card-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 7px;
  }

  .mini-tag {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-secondary);
  }

  .mini-tag:hover {
    background: var(--accent-soft);
    color: var(--accent-text);
  }

  .card-actions {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    flex-shrink: 0;
  }

  .mini-action {
    width: 26px;
    height: 26px;
    border-radius: 6px;
    font-size: 14px;
    color: var(--text-secondary);
    background: var(--bg-subtle);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background-color 0.14s ease, color 0.14s ease;
  }

  .mini-action:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .mini-action.pinned {
    color: var(--pin);
  }

  .mini-action.danger:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .empty-state {
    padding: 44px 20px;
    text-align: center;
    color: var(--text-secondary);
  }

  .empty-title {
    margin: 0 0 4px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .empty-sub {
    margin: 0 0 14px;
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .empty-btn {
    padding: 6px 14px;
    border-radius: var(--radius-sm);
    background: var(--accent);
    color: #ffffff;
    font-size: 13px;
    font-weight: 550;
  }

  .empty-btn:hover {
    background: var(--accent-hover);
  }

  .conn-bar {
    height: 28px;
    width: 100%;
    padding: 0 11px;
    border-top: 1px solid var(--border);
    background: var(--bg-surface);
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 11.5px;
    color: var(--text-secondary);
    flex-shrink: 0;
    text-align: left;
  }

  .conn-bar:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .conn-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    flex-shrink: 0;
    background: var(--text-muted);
  }

  .conn-dot.ok {
    background: var(--success);
  }

  .conn-dot.warn {
    background: var(--pin);
  }

  .conn-dot.err {
    background: var(--danger);
  }

  .conn-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
