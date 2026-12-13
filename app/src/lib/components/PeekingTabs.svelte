<script lang="ts">
  import type { DockEdge } from '$lib/types';

  interface Props {
    edge: DockEdge;
    locked: boolean;
    topTags: string[];
    onOpenAll: () => void;
    onOpenTag: (tag: string) => void;
    onNewNote: () => void;
  }

  let { edge, locked, topTags, onOpenAll, onOpenTag, onNewNote }: Props = $props();

  const TAG_COLORS = ['#10b981', '#0ea5e9', '#f59e0b'];
  const visibleTags = $derived(locked ? [] : topTags.slice(0, 3));
</script>

<div class="rail" class:left={edge === 'left'} class:right={edge === 'right'}>
  <button
    type="button"
    class="tab primary"
    onclick={onOpenAll}
    title={locked ? 'Odomknúť Poznámky (Alt+N)' : 'Rozbaliť všetky poznámky (Alt+N)'}
  >
    <span>{locked ? '🔒 Poznámky' : 'Poznámky'}</span>
  </button>

  {#each visibleTags as tag, i (tag)}
    <button
      type="button"
      class="tab tag-tab"
      style="--tab-accent: {TAG_COLORS[i % TAG_COLORS.length]}"
      onclick={() => onOpenTag(tag)}
      title="Otvoriť #{tag}"
    >
      <span>#{tag}</span>
    </button>
  {/each}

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
    justify-content: center;
    gap: 6px;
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
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.18);
    transition: width 0.14s ease, background-color 0.14s ease;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    max-height: 104px;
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
    background: var(--bg-hover);
  }

  .tab.primary {
    background: var(--accent);
    color: #ffffff;
    border-color: var(--accent-hover);
    padding: 12px 0;
  }

  .tab.primary:hover {
    background: var(--accent-hover);
  }

  .rail.right .tab.tag-tab {
    border-left: 3px solid var(--tab-accent);
  }

  .rail.left .tab.tag-tab {
    border-right: 3px solid var(--tab-accent);
  }

  .tab.plus-tab {
    padding: 8px 0;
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
