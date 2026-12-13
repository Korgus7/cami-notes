<script lang="ts">
  import type { DockEdge, SyncStatus, ThemeMode, VaultMeta } from '$lib/types';
  import { MAX_FONT_SIZE, MIN_FONT_SIZE } from '$lib/storage/prefs';

  interface Props {
    showBack: boolean;
    locked: boolean;
    isDesktop: boolean;
    edge: DockEdge;
    alwaysOnTop: boolean;
    theme: ThemeMode;
    resolvedTheme: 'dark' | 'light';
    fontSize: number;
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
    onChangeFontSize: (next: number) => void;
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
    fontSize,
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
    onChangeFontSize,
    onToggleEdge,
    onToggleAlwaysOnTop,
    onCollapse,
    onHide
  }: Props = $props();

  let menuOpen = $state(false);
  let menuWrapEl = $state<HTMLDivElement | null>(null);

  const themeLabel = $derived(
    theme === 'system'
      ? `Systémová (${resolvedTheme === 'dark' ? 'tmavá' : 'svetlá'})`
      : theme === 'dark'
        ? 'Tmavá'
        : 'Svetlá'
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

  function handleWindowClick(e: MouseEvent) {
    if (!menuOpen) return;
    const target = e.target as Node | null;
    if (menuWrapEl && target && !menuWrapEl.contains(target)) {
      menuOpen = false;
    }
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if (menuOpen && e.key === 'Escape') {
      menuOpen = false;
    }
  }

  function runAndClose(fn: () => void) {
    menuOpen = false;
    fn();
  }
</script>

<svelte:window onclick={handleWindowClick} onkeydown={handleWindowKeydown} />

<header class="topbar" data-tauri-drag-region>
  {#if isDesktop}
    <button
      class="icon-btn collapse-edge-btn"
      onclick={onCollapse}
      title="Zasunúť na záložky pri okraji (Alt+N)"
      aria-label="Zasunúť na záložky"
    >
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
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
        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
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
      <button class="icon-btn primary-btn" onclick={onNewNote} title="Nová poznámka (Ctrl+N)" aria-label="Nová poznámka">
        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>

      {#if aiActive}
        <button
          class="icon-btn ai-btn"
          class:active={aiChatOpen}
          onclick={onToggleAiChat}
          title="AI chat nad poznámkami"
          aria-label="AI chat"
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
          aria-label="Synchronizovať"
        >
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
            <path d="M21 3v5h-5" />
          </svg>
        </button>
      {/if}
    {/if}

    <div class="menu-wrap" bind:this={menuWrapEl}>
      <button
        type="button"
        class="icon-btn menu-trigger"
        class:active={menuOpen}
        onclick={() => (menuOpen = !menuOpen)}
        title="Menu a nastavenia"
        aria-label="Menu a nastavenia"
        aria-expanded={menuOpen}
      >
        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
        {#if syncDotClass}
          <span class="status-pip {syncDotClass}"></span>
        {/if}
      </button>

      {#if menuOpen}
        <div class="hamburger-menu" role="menu">
          {#if !locked}
            <button
              type="button"
              class="menu-item"
              role="menuitem"
              onclick={() => runAndClose(onOpenAccount)}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
              <span class="menu-item-label">Nastavenia &amp; E2EE</span>
              {#if syncDotClass}
                <span class="menu-dot {syncDotClass}"></span>
              {/if}
            </button>

            {#if vaultMode !== 'none'}
              <button
                type="button"
                class="menu-item"
                role="menuitem"
                onclick={() => runAndClose(onLock)}
              >
                <svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor">
                  <path fill-rule="evenodd" clip-rule="evenodd" d="M7 10V7.5a5 5 0 0 1 10 0V10h1.5A2.5 2.5 0 0 1 21 12.5v7A2.5 2.5 0 0 1 18.5 22h-13A2.5 2.5 0 0 1 3 19.5v-7A2.5 2.5 0 0 1 5.5 10H7Zm2.2 0h5.6V7.5a2.8 2.8 0 1 0-5.6 0V10Zm2.8 4a1.5 1.5 0 0 0-.9 2.7V18a.9.9 0 1 0 1.8 0v-1.3A1.5 1.5 0 0 0 12 14Z" />
                </svg>
                <span class="menu-item-label">Zamknúť trezor</span>
                {#if isDesktop}
                  <span class="menu-hint">Ctrl+L</span>
                {/if}
              </button>
            {/if}

            <div class="menu-sep"></div>
          {/if}

          <div class="menu-font-row">
            <span class="menu-font-label">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M4 20L10 4l6 16" />
                <path d="M6.5 14h7" />
                <path d="M18 11v9" />
                <path d="M15 15.5h6" />
              </svg>
              <span>Veľkosť písma</span>
            </span>
            <div class="font-stepper">
              <button
                type="button"
                class="step-btn step-small"
                disabled={fontSize <= MIN_FONT_SIZE}
                onclick={() => onChangeFontSize(fontSize - 1)}
                title="Zmenšiť písmo"
                aria-label="Zmenšiť písmo"
              >
                A
              </button>
              <button
                type="button"
                class="step-btn step-large"
                disabled={fontSize >= MAX_FONT_SIZE}
                onclick={() => onChangeFontSize(fontSize + 1)}
                title="Zväčšiť písmo"
                aria-label="Zväčšiť písmo"
              >
                A
              </button>
            </div>
          </div>

          <button
            type="button"
            class="menu-item"
            role="menuitem"
            onclick={onToggleTheme}
          >
            {#if resolvedTheme === 'dark'}
              <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="4.2" fill="currentColor" />
                <path d="M12 2v2.2M12 19.8V22M4.93 4.93l1.55 1.55M17.52 17.52l1.55 1.55M2 12h2.2M19.8 12H22M6.48 17.52l-1.55 1.55M19.07 4.93l-1.55 1.55" />
              </svg>
            {:else}
              <svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor">
                <path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79Z" />
              </svg>
            {/if}
            <span class="menu-item-label">Téma: {themeLabel}</span>
          </button>

          {#if isDesktop}
            <div class="menu-sep"></div>

            <button
              type="button"
              class="menu-item"
              role="menuitem"
              onclick={() => runAndClose(onToggleEdge)}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                {#if edge === 'right'}
                  <path d="M9 4v16" />
                {:else}
                  <path d="M15 4v16" />
                {/if}
              </svg>
              <span class="menu-item-label">
                {edge === 'right' ? 'Pripnúť k ľavému okraju' : 'Pripnúť k pravému okraju'}
              </span>
            </button>

            <button
              type="button"
              class="menu-item"
              class:active-item={alwaysOnTop}
              role="menuitem"
              onclick={onToggleAlwaysOnTop}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill={alwaysOnTop ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 17v5" />
                <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
              </svg>
              <span class="menu-item-label">Vždy navrchu</span>
              <span class="menu-pill" class:on={alwaysOnTop}>{alwaysOnTop ? 'ZAP' : 'VYP'}</span>
            </button>

            <button
              type="button"
              class="menu-item danger-item"
              role="menuitem"
              onclick={() => runAndClose(onHide)}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
              <span class="menu-item-label">Skryť úplne do lišty</span>
            </button>
          {/if}
        </div>
      {/if}
    </div>
  </div>
</header>

<style>
  .topbar {
    height: 48px;
    padding: 0 10px 0 8px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
    position: relative;
    z-index: 40;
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
    gap: 7px;
    min-width: 0;
  }

  .brand-dot {
    width: 9px;
    height: 9px;
    border-radius: 999px;
    background: var(--accent);
    flex-shrink: 0;
  }

  .brand-dot.encrypted {
    background: var(--success);
  }

  .brand-title {
    font-weight: 700;
    font-size: 16px;
    letter-spacing: -0.01em;
    white-space: nowrap;
  }

  .count-badge {
    font-size: 12px;
    font-weight: 650;
    color: var(--text-secondary);
    background: var(--bg-subtle);
    padding: 2px 8px;
    border-radius: 999px;
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }

  .icon-btn {
    position: relative;
    height: 36px;
    min-width: 36px;
    padding: 0 7px;
    border-radius: var(--radius-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    color: var(--text-primary);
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
    padding: 0 10px 0 4px;
    font-size: 15px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .primary-btn {
    background: var(--accent);
    color: #ffffff;
  }

  .primary-btn:hover {
    background: var(--accent-hover);
    color: #ffffff;
  }

  .ai-btn {
    font-size: 18px;
    font-weight: 700;
    color: var(--accent-text);
  }

  .menu-wrap {
    position: relative;
  }

  .hamburger-menu {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    width: 268px;
    max-width: calc(100vw - 20px);
    padding: 6px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    box-shadow: var(--shadow-md);
    display: flex;
    flex-direction: column;
    gap: 3px;
    z-index: 90;
  }

  .menu-item {
    width: 100%;
    min-height: 38px;
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 13.5px;
    font-weight: 550;
    color: var(--text-primary);
    text-align: left;
  }

  .menu-item:hover {
    background: var(--bg-hover);
  }

  .menu-item.active-item {
    color: var(--accent-text);
    background: var(--accent-soft);
  }

  .menu-item.danger-item:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .menu-item-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .menu-hint {
    font-size: 11px;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .menu-pill {
    font-size: 10.5px;
    font-weight: 700;
    padding: 2px 6px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-muted);
  }

  .menu-pill.on {
    background: var(--accent);
    color: #ffffff;
  }

  .menu-dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    flex-shrink: 0;
  }

  .menu-sep {
    height: 1px;
    margin: 4px 6px;
    background: var(--border);
  }

  .menu-font-row {
    min-height: 40px;
    padding: 6px 10px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 13.5px;
    font-weight: 550;
    color: var(--text-primary);
  }

  .menu-font-label {
    display: inline-flex;
    align-items: center;
    gap: 10px;
  }

  .font-stepper {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: var(--bg-subtle);
    padding: 2px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
  }

  .step-btn {
    min-width: 30px;
    height: 28px;
    padding: 0 6px;
    border-radius: 4px;
    font-weight: 800;
    line-height: 1;
    color: var(--text-primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .step-small {
    font-size: 12.5px;
  }

  .step-large {
    font-size: 19px;
  }

  .step-btn:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  .step-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .status-pip {
    position: absolute;
    right: 4px;
    bottom: 4px;
    width: 7px;
    height: 7px;
    border-radius: 999px;
    border: 1.5px solid var(--bg-surface);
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
