<script lang="ts">
  import type { DockEdge, SyncStatus, ThemeMode, VaultMeta } from '$lib/types';

  interface Props {
    showBack: boolean;
    locked: boolean;
    isDesktop: boolean;
    edge: DockEdge;
    alwaysOnTop: boolean;
    theme: ThemeMode;
    resolvedTheme: 'dark' | 'light';
    noteCount: number;
    vaultMode: VaultMeta['mode'];
    syncStatus: SyncStatus;
    dirtyCount: number;
    aiActive: boolean;
    aiChatOpen: boolean;
    onBack: () => void;
    onNewNote: () => void;
    onToggleAiChat: () => void;
    onOpenAccount: () => void;
    onSyncNow: () => void;
    onLock: () => void;
    onToggleTheme: () => void;
    onToggleEdge: () => void;
    onToggleAlwaysOnTop: () => void;
    onCollapse: () => void;
    onHide: () => void;
  }

  let {
    showBack,
    locked,
    isDesktop,
    edge,
    alwaysOnTop,
    theme,
    resolvedTheme,
    noteCount,
    vaultMode,
    syncStatus,
    dirtyCount,
    aiActive,
    aiChatOpen,
    onBack,
    onNewNote,
    onToggleAiChat,
    onOpenAccount,
    onSyncNow,
    onLock,
    onToggleTheme,
    onToggleEdge,
    onToggleAlwaysOnTop,
    onCollapse,
    onHide
  }: Props = $props();

  const themeTitle = $derived(
    theme === 'system'
      ? `Téma: Systémová (${resolvedTheme === 'dark' ? 'tmavá' : 'svetlá'})`
      : theme === 'dark'
        ? 'Téma: Tmavá (klikni pre prepnutie)'
        : 'Téma: Svetlá (klikni pre prepnutie)'
  );

  const accountTitle = $derived(
    vaultMode === 'synced'
      ? `E2EE synchronizácia: ${syncStatus.message}`
      : vaultMode === 'local'
        ? 'Lokálny E2EE trezor (klikni pre nastavenia syncu)'
        : 'Zapnúť E2EE šifrovanie / Prihlásiť sa'
  );

  const syncDotClass = $derived(
    vaultMode === 'none'
      ? ''
      : syncStatus.state === 'error'
        ? 'dot-error'
        : syncStatus.state === 'offline' || dirtyCount > 0
          ? 'dot-warn'
          : 'dot-ok'
  );
</script>

<header class="topbar" data-tauri-drag-region>
  {#if isDesktop}
    <button
      class="icon-btn collapse-edge-btn"
      onclick={onCollapse}
      title="Zasunúť na záložky pri okraji (Alt+N)"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        {#if edge === 'right'}
          <path d="M9 18l6-6-6-6" />
        {:else}
          <path d="M15 18l-6-6 6-6" />
        {/if}
      </svg>
    </button>
  {/if}

  <div class="left" data-tauri-drag-region>
    {#if showBack && !locked}
      <button class="icon-btn back-btn" onclick={onBack} title="Späť na zoznam (Esc)">
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M15 18l-6-6 6-6" />
        </svg>
        <span>Zoznam</span>
      </button>
    {:else}
      <div class="brand" data-tauri-drag-region>
        <span class="brand-dot" class:encrypted={vaultMode !== 'none'} title={accountTitle}></span>
        <span class="brand-title" data-tauri-drag-region>Poznámky</span>
        {#if !locked}
          <span class="count-badge">{noteCount}</span>
        {/if}
      </div>
    {/if}
  </div>

  <div class="actions">
    {#if !locked}
      <button class="icon-btn primary-btn" onclick={onNewNote} title="Nová poznámka (Ctrl+N)">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>

      {#if aiActive}
        <button
          class="icon-btn ai-btn"
          class:active={aiChatOpen}
          onclick={onToggleAiChat}
          title="AI chat nad poznámkami"
        >
          ✦
        </button>
      {/if}

      {#if vaultMode === 'synced'}
        <button
          class="icon-btn"
          class:spinning={syncStatus.state === 'syncing'}
          onclick={onSyncNow}
          title="Synchronizovať teraz"
        >
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
            <path d="M21 3v5h-5" />
          </svg>
        </button>
      {/if}

      <button class="icon-btn account-btn" onclick={onOpenAccount} title={accountTitle}>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        </svg>
        {#if syncDotClass}
          <span class="status-pip {syncDotClass}"></span>
        {/if}
      </button>

      {#if vaultMode !== 'none'}
        <button class="icon-btn" onclick={onLock} title="Zamknúť trezor (Ctrl+L)">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
        </button>
      {/if}
    {/if}

    <button class="icon-btn" onclick={onToggleTheme} title={themeTitle}>
      {#if resolvedTheme === 'dark'}
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
        </svg>
      {:else}
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
        </svg>
      {/if}
    </button>

    {#if isDesktop}
      <button
        class="icon-btn"
        onclick={onToggleEdge}
        title={edge === 'right' ? 'Pripnúť k ľavému okraju' : 'Pripnúť k pravému okraju'}
      >
        {#if edge === 'right'}
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M9 4v16" />
          </svg>
        {:else}
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M15 4v16" />
          </svg>
        {/if}
      </button>

      <button
        class="icon-btn"
        class:active={alwaysOnTop}
        onclick={onToggleAlwaysOnTop}
        title={alwaysOnTop ? 'Vždy navrchu: Zapnuté' : 'Vždy navrchu: Vypnuté'}
      >
        <svg viewBox="0 0 24 24" width="15" height="15" fill={alwaysOnTop ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 17v5" />
          <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
        </svg>
      </button>

      <button class="icon-btn close-btn" onclick={onHide} title="Skryť úplne do lišty">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <path d="M18 6L6 18M6 6l12 12" />
        </svg>
      </button>
    {/if}
  </div>
</header>

<style>
  .topbar {
    height: 44px;
    padding: 0 8px 0 6px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 5px;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .collapse-edge-btn {
    flex-shrink: 0;
  }

  .left {
    display: flex;
    align-items: center;
    min-width: 0;
    flex: 1;
    height: 100%;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .brand-dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: var(--accent);
    flex-shrink: 0;
  }

  .brand-dot.encrypted {
    background: var(--success);
  }

  .brand-title {
    font-weight: 650;
    font-size: 14px;
    letter-spacing: -0.01em;
    white-space: nowrap;
  }

  .count-badge {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted);
    background: var(--bg-subtle);
    padding: 1px 6px;
    border-radius: 999px;
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }

  .icon-btn {
    position: relative;
    height: 28px;
    min-width: 27px;
    padding: 0 5px;
    border-radius: var(--radius-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    color: var(--text-secondary);
    transition: background-color 0.14s ease, color 0.14s ease;
  }

  .icon-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .icon-btn.active {
    color: var(--accent-text);
    background: var(--accent-soft);
  }

  .back-btn {
    padding: 0 8px 0 4px;
    font-size: 13px;
    font-weight: 550;
    color: var(--text-primary);
  }

  .primary-btn {
    background: var(--accent);
    color: #ffffff;
    margin-right: 2px;
  }

  .primary-btn:hover {
    background: var(--accent-hover);
    color: #ffffff;
  }

  .ai-btn {
    font-size: 14px;
    font-weight: 700;
    color: var(--accent-text);
  }

  .close-btn:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .status-pip {
    position: absolute;
    right: 3px;
    bottom: 3px;
    width: 6px;
    height: 6px;
    border-radius: 999px;
    border: 1px solid var(--bg-surface);
  }

  .dot-ok {
    background: var(--success);
  }

  .dot-warn {
    background: var(--pin);
  }

  .dot-error {
    background: var(--danger);
  }

  .spinning svg {
    animation: spin 0.9s linear infinite;
  }

  @keyframes spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }
</style>
