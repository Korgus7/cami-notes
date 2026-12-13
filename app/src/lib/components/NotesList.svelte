<script lang="ts">
  import type { Note } from '$lib/types';
  import { extractPreviewSnippet, formatRelativeTime } from '$lib/utils/markdown';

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
    onSearchChange: (value: string) => void;
    onSelectTag: (tag: string | null) => void;
    onToggleTrash: (trash: boolean) => void;
    onSelectNote: (id: string) => void;
    onTogglePin: (id: string) => void;
    onDeleteNote: (id: string) => void;
    onRestoreNote: (id: string) => void;
    onPermanentDelete: (id: string) => void;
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
    onSearchChange,
    onSelectTag,
    onToggleTrash,
    onSelectNote,
    onTogglePin,
    onDeleteNote,
    onRestoreNote,
    onPermanentDelete,
    onNewNote
  }: Props = $props();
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

  <div class="notes-scroll">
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
          {@const tintClass = note.color && note.color !== 'default' ? `note-tint-${note.color}` : ''}
          <li class="note-item {tintClass}" class:has-tint={Boolean(tintClass)} class:selected={selectedId === note.id}>
            <div
              class="note-card"
              role="button"
              tabindex="0"
              onclick={() => onSelectNote(note.id)}
              onkeydown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectNote(note.id);
                }
              }}
            >
              <div class="note-header">
                <span class="note-title">
                  {#if note.pinned && !note.deleted}
                    <span class="pin-mark" title="Pripnutá">★</span>
                  {/if}
                  {note.title.trim() || 'Bez názvu'}
                </span>
                <span class="note-time">{formatRelativeTime(note.updated_at)}</span>
              </div>

              {#if snippet}
                <p class="note-snippet">{snippet}</p>
              {:else}
                <p class="note-snippet empty">Prázdna poznámka…</p>
              {/if}

              {#if note.tags.length > 0}
                <div class="card-tags">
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

            <div class="card-actions">
              {#if !note.deleted}
                <button
                  class="mini-action"
                  class:pinned={note.pinned}
                  onclick={(e) => {
                    e.stopPropagation();
                    onTogglePin(note.id);
                  }}
                  title={note.pinned ? 'Odopnúť' : 'Pripnúť navrch'}
                >
                  ★
                </button>
                <button
                  class="mini-action danger"
                  onclick={(e) => {
                    e.stopPropagation();
                    onDeleteNote(note.id);
                  }}
                  title="Presunúť do koša"
                >
                  ✕
                </button>
              {:else}
                <button
                  class="mini-action"
                  onclick={(e) => {
                    e.stopPropagation();
                    onRestoreNote(note.id);
                  }}
                  title="Obnoviť poznámku"
                >
                  ↺
                </button>
                <button
                  class="mini-action danger"
                  onclick={(e) => {
                    e.stopPropagation();
                    onPermanentDelete(note.id);
                  }}
                  title="Odstrániť natrvalo"
                >
                  ✕
                </button>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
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

  .tag-count {
    font-size: 11px;
    opacity: 0.75;
  }

  .notes-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 8px;
  }

  .note-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .note-item {
    position: relative;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    transition: border-color 0.14s ease, background-color 0.14s ease, box-shadow 0.14s ease;
  }

  .note-item.has-tint {
    background: var(--note-bg);
    border-color: var(--note-border);
  }

  .note-item:hover {
    border-color: var(--border-strong);
    box-shadow: var(--shadow-sm);
  }

  .note-item.selected {
    border-color: var(--accent);
    background: var(--bg-active);
  }

  .note-item.has-tint.selected {
    background: var(--note-bg);
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }

  .note-card {
    padding: 10px 11px;
    cursor: pointer;
    border-radius: var(--radius-md);
  }

  .note-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 3px;
  }

  .note-title {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .pin-mark {
    color: var(--pin);
    margin-right: 3px;
    font-size: 12px;
  }

  .note-time {
    font-size: 11px;
    color: var(--text-muted);
    white-space: nowrap;
    flex-shrink: 0;
  }

  .note-snippet {
    margin: 0;
    font-size: 12.5px;
    line-height: 1.42;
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
    font-size: 11px;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-secondary);
  }

  .mini-tag:hover {
    background: var(--accent-soft);
    color: var(--accent-text);
  }

  .card-actions {
    position: absolute;
    top: 7px;
    right: 7px;
    display: flex;
    gap: 2px;
    opacity: 0;
    background: var(--bg-surface);
    padding: 2px;
    border-radius: var(--radius-sm);
    box-shadow: var(--shadow-sm);
    transition: opacity 0.14s ease;
  }

  .note-item:hover .card-actions,
  .note-item:focus-within .card-actions {
    opacity: 1;
  }

  .mini-action {
    width: 22px;
    height: 22px;
    border-radius: 4px;
    font-size: 12px;
    color: var(--text-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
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
</style>
