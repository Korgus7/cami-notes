<script lang="ts">
  import type { DockEdge, Note } from '$lib/types';
  import { getCustomNoteStyle } from '$lib/utils/colors';

  interface Props {
    edge: DockEdge;
    locked: boolean;
    notes: Note[];
    ringingIds: string[];
    onOpenAll: () => void;
    onOpenNote: (id: string) => void;
    onNewNote: () => void;
  }

  let { edge, locked, notes, ringingIds, onOpenAll, onOpenNote, onNewNote }: Props = $props();

  const MAX_VISIBLE_TABS = 8;

  const visibleNotes = $derived(locked ? [] : notes.slice(0, MAX_VISIBLE_TABS));
</script>

<div class="rail" class:left={edge === 'left'} class:right={edge === 'right'}>
  {#if locked || visibleNotes.length === 0}
    <button
      type="button"
      class="tab primary"
      onclick={onOpenAll}
      title={locked ? 'Odomknúť Poznámky (Alt+N)' : 'Otvoriť Poznámky (Alt+N)'}
    >
      <span>{locked ? 'Poznámky (zamknuté)' : 'Poznámky'}</span>
    </button>
  {:else}
    {#each visibleNotes as note (note.id)}
      {@const customStyle = getCustomNoteStyle(note.color)}
      {@const label = note.title.trim() || 'Bez názvu'}
      {@const isRinging = ringingIds.includes(note.id)}
      <button
        type="button"
        class="tab note-tab"
        class:has-color={Boolean(customStyle)}
        class:ringing={isRinging}
        style={customStyle}
        onclick={() => onOpenNote(note.id)}
        title={isRinging ? `PRIPOMIENKA: ${label}` : label}
      >
        <span>{isRinging ? `! ${label}` : note.pinned ? `★ ${label}` : label}</span>
      </button>
    {/each}
  {/if}

  {#if !locked}
    <button
      type="button"
      class="tab plus-tab"
      onclick={onNewNote}
      title="Nová poznámka"
    >
      <span>+</span>
    </button>
  {/if}
</div>

<style>
  .rail {
    height: 100vh;
    width: 100vw;
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    gap: 5px;
    padding: 4px 0;
    background: transparent;
    overflow: hidden;
  }

  .rail.right {
    align-items: flex-end;
  }

  .rail.left {
    align-items: flex-start;
  }

  .tab {
    width: 30px;
    padding: 10px 0;
    display: flex;
    align-items: center;
    justify-content: center;
    writing-mode: vertical-rl;
    text-orientation: mixed;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.01em;
    background: var(--bg-surface);
    color: var(--text-primary);
    border: 1px solid var(--border-strong);
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
    transition: width 0.14s ease, filter 0.14s ease;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-height: 108px;
    flex-shrink: 0;
  }

  .rail.right .tab {
    border-right: none;
    border-radius: 9px 0 0 9px;
  }

  .rail.left .tab {
    border-left: none;
    border-radius: 0 9px 9px 0;
  }

  .tab:hover {
    width: 35px;
    filter: brightness(0.96);
  }

  .tab.primary {
    background: var(--accent);
    color: #ffffff;
    border-color: var(--accent-hover);
    padding: 12px 0;
  }

  .tab.note-tab.has-color {
    background: var(--note-bg);
    color: var(--note-fg);
    border-color: var(--note-border);
  }

  .tab.note-tab.ringing {
    animation: tab-blink 0.95s ease-in-out infinite;
    width: 34px;
  }

  @keyframes tab-blink {
    0%, 100% {
      background: #ef4444;
      color: #ffffff;
      border-color: #b91c1c;
    }
    50% {
      background: #f59e0b;
      color: #111827;
      border-color: #d97706;
    }
  }

  .rail.right .tab.note-tab:not(.has-color) {
    border-left: 3px solid var(--accent);
  }

  .rail.left .tab.note-tab:not(.has-color) {
    border-right: 3px solid var(--accent);
  }

  .tab.plus-tab {
    padding: 7px 0;
    font-size: 15px;
    font-weight: 700;
    writing-mode: horizontal-tb;
    color: var(--accent-text);
  }

  .rail.right .tab.plus-tab {
    border-left: 3px solid var(--accent);
  }

  .rail.left .tab.plus-tab {
    border-right: 3px solid var(--accent);
  }
</style>
