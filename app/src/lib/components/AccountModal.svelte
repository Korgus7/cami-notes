<script lang="ts">
  import type { SyncStatus, VaultMeta } from '$lib/types';
  import type { AiKeyStatus, AiSettings } from '$lib/ai/types';
  import type { UpdateCheckResult } from '$lib/tauri/updater';
  import { formatRelativeTime } from '$lib/utils/markdown';
  import AiSettingsSection from '$lib/components/AiSettingsSection.svelte';
  import VoiceSettingsSection from '$lib/components/VoiceSettingsSection.svelte';
  import type { VoiceSettings } from '$lib/voice/settings';

  interface Props {
    vaultMeta: VaultMeta;
    syncStatus: SyncStatus;
    dirtyCount: number;
    pendingRecoveryKey: string | null;
    busy: boolean;
    error: string | null;
    aiSettings: AiSettings;
    aiKeyStatus: AiKeyStatus;
    voiceSettings: VoiceSettings;
    biometricAvailable: boolean;
    biometricLabel: string;
    isDesktop: boolean;
    autostartEnabled: boolean;
    appVersion: string;
    updateInfo: UpdateCheckResult | null;
    updateChecking: boolean;
    updateInstalling: boolean;
    updateProgress: number | null;
    updateError: string | null;
    onCheckForUpdate: () => void;
    onInstallUpdate: () => void;
    onUpdateAiSettings: (next: AiSettings) => void;
    onUpdateAiKeyStatus: (next: AiKeyStatus) => void;
    onUpdateVoiceSettings: (next: VoiceSettings) => void;
    onToggleAutostart: (enabled: boolean) => void;
    onEnableBiometric: (password: string) => Promise<boolean>;
    onDisableBiometric: () => void;
    onClose: () => void;
    onLogin: (params: { apiBaseUrl: string; username: string; password: string }) => void;
    onRegister: (params: {
      apiBaseUrl: string;
      username: string;
      password: string;
      inviteCode: string;
    }) => void;
    onEnableLocalE2ee: (password: string) => void;
    onRefreshSession: (password: string) => void;
    onSyncNow: () => void;
    onLockNow: () => void;
    onLogout: () => void;
    onConfirmRecoverySaved: () => void;
    onClearError: () => void;
  }

  let {
    vaultMeta,
    syncStatus,
    dirtyCount,
    pendingRecoveryKey,
    busy,
    error,
    aiSettings,
    aiKeyStatus,
    voiceSettings,
    biometricAvailable,
    biometricLabel,
    isDesktop,
    autostartEnabled,
    appVersion,
    updateInfo,
    updateChecking,
    updateInstalling,
    updateProgress,
    updateError,
    onCheckForUpdate,
    onInstallUpdate,
    onUpdateAiSettings,
    onUpdateAiKeyStatus,
    onUpdateVoiceSettings,
    onToggleAutostart,
    onEnableBiometric,
    onDisableBiometric,
    onClose,
    onLogin,
    onRegister,
    onEnableLocalE2ee,
    onRefreshSession,
    onSyncNow,
    onLockNow,
    onLogout,
    onConfirmRecoverySaved,
    onClearError
  }: Props = $props();

  let mainSection = $state<'account' | 'voice' | 'ai'>('account');
  let tab = $state<'login' | 'register' | 'local'>('login');
  let apiBaseUrl = $state('');
  let showServerSettings = $state(false);

  let username = $state('');
  let password = $state('');
  let confirmPassword = $state('');
  let inviteCode = $state('');
  let reauthPassword = $state('');
  let showPassword = $state(false);
  let showConfirmPassword = $state(false);
  let showReauthPassword = $state(false);
  let showBioEnroll = $state(false);
  let bioPassword = $state('');
  let showBioPassword = $state(false);

  let localError = $state<string | null>(null);
  let copied = $state(false);
  let recoveryConfirmed = $state(false);
  let confirmLogout = $state(false);

  $effect(() => {
    if (!apiBaseUrl && vaultMeta.apiBaseUrl) {
      apiBaseUrl = vaultMeta.apiBaseUrl;
    }
  });

  const displayError = $derived(localError ?? error);

  function switchTab(next: 'login' | 'register' | 'local') {
    tab = next;
    localError = null;
    onClearError();
  }

  function handleAuthSubmit(e: Event) {
    e.preventDefault();
    if (busy) return;
    localError = null;
    onClearError();

    const cleanUrl = (apiBaseUrl.trim() || vaultMeta.apiBaseUrl).replace(/\/+$/, '');

    if (tab === 'login') {
      if (username.trim().length < 3 || !password) {
        localError = 'Zadaj používateľské meno a heslo.';
        return;
      }
      onLogin({ apiBaseUrl: cleanUrl, username: username.trim(), password });
      return;
    }

    if (tab === 'register') {
      if (username.trim().length < 3) {
        localError = 'Používateľské meno musí mať aspoň 3 znaky.';
        return;
      }
      if (password.length < 8) {
        localError = 'Heslo musí mať aspoň 8 znakov.';
        return;
      }
      if (password !== confirmPassword) {
        localError = 'Heslá sa nezhodujú.';
        return;
      }
      if (!inviteCode.trim()) {
        localError = 'Zadaj pozývací kód.';
        return;
      }
      onRegister({
        apiBaseUrl: cleanUrl,
        username: username.trim(),
        password,
        inviteCode: inviteCode.trim()
      });
      return;
    }

    // Local E2EE only
    if (password.length < 8) {
      localError = 'Heslo musí mať aspoň 8 znakov.';
      return;
    }
    if (password !== confirmPassword) {
      localError = 'Heslá sa nezhodujú.';
      return;
    }
    onEnableLocalE2ee(password);
  }

  function handleReauthSubmit(e: Event) {
    e.preventDefault();
    if (busy || !reauthPassword) return;
    onRefreshSession(reauthPassword);
    reauthPassword = '';
  }

  async function handleBioEnrollSubmit(e: Event) {
    e.preventDefault();
    if (busy) return;
    localError = null;
    onClearError();
    if (!bioPassword) {
      localError = 'Zadaj heslo k trezoru.';
      return;
    }
    const ok = await onEnableBiometric(bioPassword);
    if (ok) {
      bioPassword = '';
      showBioEnroll = false;
    }
  }

  async function copyRecoveryKey() {
    if (!pendingRecoveryKey) return;
    try {
      await navigator.clipboard.writeText(pendingRecoveryKey);
      copied = true;
      setTimeout(() => (copied = false), 2500);
    } catch {
      // ignore
    }
  }

  function downloadRecoveryKey() {
    if (!pendingRecoveryKey) return;
    const text = [
      'Poznámky – Záložný kľúč (Recovery Key)',
      '========================================',
      vaultMeta.username ? `Účet: ${vaultMeta.username}` : 'Režim: Lokálny E2EE trezor',
      `Vytvorené: ${new Date().toLocaleString('sk-SK')}`,
      '',
      `Záložný kľúč: ${pendingRecoveryKey}`,
      '',
      'Ulož si tento kľúč na bezpečné miesto. Umožní ti odomknúť',
      'zašifrované poznámky v prípade zabudnutého hesla.'
    ].join('\n');

    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'poznamky-zalozny-kluc.txt';
    a.click();
    URL.revokeObjectURL(url);
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="backdrop"
  onclick={(e) => {
    if (e.target === e.currentTarget && !pendingRecoveryKey) {
      onClose();
    }
  }}
>
  <div class="modal" role="dialog" aria-modal="true" aria-label="E2EE a synchronizácia">
    <div class="modal-head">
      <h2>
        {#if pendingRecoveryKey}
          Ulož si záložný kľúč
        {:else}
          Nastavenia
        {/if}
      </h2>
      {#if !pendingRecoveryKey}
        <button type="button" class="close-x" onclick={onClose} title="Zavrieť">×</button>
      {/if}
    </div>

    {#if !pendingRecoveryKey}
      <div class="section-bar" role="tablist">
        <button
          type="button"
          class="section-tab"
          class:active={mainSection === 'account'}
          onclick={() => (mainSection = 'account')}
        >
          E2EE &amp; Sync
        </button>
        <button
          type="button"
          class="section-tab"
          class:active={mainSection === 'voice'}
          onclick={() => (mainSection = 'voice')}
        >
          Hlas
        </button>
        <button
          type="button"
          class="section-tab"
          class:active={mainSection === 'ai'}
          onclick={() => (mainSection = 'ai')}
        >
          AI doplnok
        </button>
      </div>
    {/if}

    <div class="modal-body">
      {#if !pendingRecoveryKey && mainSection === 'ai'}
        <AiSettingsSection
          settings={aiSettings}
          keyStatus={aiKeyStatus}
          onUpdateSettings={onUpdateAiSettings}
          onUpdateKeyStatus={onUpdateAiKeyStatus}
        />
      {:else if !pendingRecoveryKey && mainSection === 'voice'}
        <VoiceSettingsSection
          settings={voiceSettings}
          onUpdateSettings={onUpdateVoiceSettings}
        />
      {:else if pendingRecoveryKey}
        <div class="recovery-box">
          <div class="disconnected-banner">
          ● Nepripojené k serveru – poznámky sa zatiaľ ukladajú iba v tomto zariadení.
        </div>

        <p class="info-text">
            Tvoje poznámky sú šifrované <strong>AES-GCM 256-bit</strong> priamo v zariadení.
            Ak zabudneš heslo, tento záložný kľúč je jediný spôsob, ako ich obnoviť.
          </p>

          <div class="key-display">{pendingRecoveryKey}</div>

          <div class="key-actions">
            <button type="button" class="secondary-btn" onclick={copyRecoveryKey}>
              {copied ? 'Skopírované ✓' : 'Kopírovať kľúč'}
            </button>
            <button type="button" class="secondary-btn" onclick={downloadRecoveryKey}>
              Stiahnuť .txt
            </button>
          </div>

          <label class="confirm-check">
            <input type="checkbox" bind:checked={recoveryConfirmed} />
            <span>Uložil som si záložný kľúč na bezpečné miesto</span>
          </label>

          <button
            type="button"
            class="primary-btn full"
            disabled={!recoveryConfirmed}
            onclick={() => {
              recoveryConfirmed = false;
              onConfirmRecoverySaved();
            }}
          >
            Pokračovať do poznámok
          </button>
        </div>
      {:else if vaultMeta.mode === 'synced'}
        <div class="account-summary">
          <div class="summary-row">
            <span class="label">Používateľ</span>
            <span class="value">@{vaultMeta.username}</span>
          </div>
          <div class="summary-row">
            <span class="label">Server</span>
            <span class="value mono">{vaultMeta.apiBaseUrl}</span>
          </div>
          <div class="summary-row">
            <span class="label">Šifrovanie</span>
            <span class="value badge-ok">E2EE AES-GCM 256</span>
          </div>
          <div class="summary-row">
            <span class="label">Stav</span>
            <span
              class="value"
              class:badge-ok={syncStatus.state === 'synced'}
              class:badge-warn={syncStatus.state === 'offline' || syncStatus.state === 'syncing'}
              class:badge-err={syncStatus.state === 'error'}
            >
              {syncStatus.message}
            </span>
          </div>
          <div class="summary-row">
            <span class="label">Posledný sync</span>
            <span class="value">
              {vaultMeta.lastSyncSuccessAt
                ? formatRelativeTime(vaultMeta.lastSyncSuccessAt)
                : 'Zatiaľ nesynchronizované'}
            </span>
          </div>
          {#if dirtyCount > 0}
            <div class="summary-row">
              <span class="label">Čaká na odoslanie</span>
              <span class="value">{dirtyCount} pozn.</span>
            </div>
          {/if}
        </div>

        {#if syncStatus.state === 'error' && syncStatus.authExpired}
          <form class="reauth-box" onsubmit={handleReauthSubmit}>
            <p class="reauth-title">Platnosť prihlásenia vypršala – zadaj heslo pre obnovenie:</p>
            <div class="pw-wrap">
              <input
                type={showReauthPassword ? 'text' : 'password'}
                placeholder="Heslo k účtu @{vaultMeta.username}"
                bind:value={reauthPassword}
                disabled={busy}
              />
              <button
                type="button"
                class="pw-toggle"
                onclick={() => (showReauthPassword = !showReauthPassword)}
                title={showReauthPassword ? 'Skryť heslo' : 'Ukázať heslo'}
              >
                {#if showReauthPassword}
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                    <path d="m1 1 22 22" />
                  </svg>
                {:else}
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                {/if}
              </button>
            </div>
            {#if displayError}
              <p class="error-msg">{displayError}</p>
            {/if}
            <button type="submit" class="primary-btn full" disabled={busy}>
              {busy ? 'Prihlasujem…' : 'Obnoviť prihlásenie'}
            </button>
          </form>
        {/if}

        <div class="stack-actions">
          <button
            type="button"
            class="primary-btn full"
            disabled={busy || syncStatus.state === 'syncing'}
            onclick={onSyncNow}
          >
            {syncStatus.state === 'syncing' ? 'Synchronizujem…' : 'Synchronizovať teraz'}
          </button>

          <button type="button" class="secondary-btn full" onclick={onLockNow}>
            Zamknúť trezor (Ctrl+L)
          </button>

          {#if biometricAvailable && vaultMeta.biometricWrappedMk}
            <button type="button" class="secondary-btn full" onclick={onDisableBiometric}>
              Vypnúť odomykanie ({biometricLabel})
            </button>
          {:else if biometricAvailable}
            {#if !showBioEnroll}
              <button
                type="button"
                class="secondary-btn full"
                onclick={() => {
                  localError = null;
                  onClearError();
                  showBioEnroll = true;
                }}
              >
                Zapnúť odomykanie ({biometricLabel})
              </button>
            {:else}
              <form class="bio-enroll-box" onsubmit={handleBioEnrollSubmit}>
                <p class="bio-enroll-title">Zadaj heslo k trezoru pre aktiváciu ({biometricLabel}):</p>
                <div class="pw-wrap">
                  <input
                    type={showBioPassword ? 'text' : 'password'}
                    placeholder="Heslo k trezoru"
                    bind:value={bioPassword}
                    disabled={busy}
                    autocomplete="current-password"
                  />
                  <button
                    type="button"
                    class="pw-toggle"
                    onclick={() => (showBioPassword = !showBioPassword)}
                    title={showBioPassword ? 'Skryť heslo' : 'Ukázať heslo'}
                  >
                    {#if showBioPassword}
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                        <path d="m1 1 22 22" />
                      </svg>
                    {:else}
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    {/if}
                  </button>
                </div>
                {#if displayError}
                  <p class="error-msg" role="alert">{displayError}</p>
                {/if}
                <div class="row-btns">
                  <button
                    type="button"
                    class="secondary-btn"
                    disabled={busy}
                    onclick={() => {
                      showBioEnroll = false;
                      bioPassword = '';
                      localError = null;
                      onClearError();
                    }}
                  >
                    Zrušiť
                  </button>
                  <button type="submit" class="primary-btn" disabled={busy}>
                    {busy ? 'Aktivujem…' : 'Aktivovať'}
                  </button>
                </div>
              </form>
            {/if}
          {/if}
        </div>

        <div class="danger-zone">
          {#if !confirmLogout}
            <button type="button" class="link-danger" onclick={() => (confirmLogout = true)}>
              Odhlásiť sa z tohto zariadenia…
            </button>
          {:else}
            <p class="warn-text">
              Odhlásením sa vymaže lokálna šifrovaná kópia na tomto zariadení. Poznámky na serveri ostanú.
            </p>
            <div class="row-btns">
              <button type="button" class="secondary-btn" onclick={() => (confirmLogout = false)}>
                Zrušiť
              </button>
              <button type="button" class="danger-btn" onclick={onLogout}>
                Odhlásiť sa
              </button>
            </div>
          {/if}
        </div>
      {:else}
        <div class="disconnected-banner">
          ● Nepripojené k serveru – poznámky sa zatiaľ ukladajú iba v tomto zariadení.
        </div>

        <p class="info-text">
          {#if vaultMeta.mode === 'local'}
            Máš zapnutý lokálny E2EE trezor. Prihlásením alebo registráciou pripojíš šifrovanú synchronizáciu cez server.
          {:else}
            Poznámky sa šifrujú priamo v tvojom zariadení. Server vidí iba zašifrovaný obsah.
          {/if}
        </p>

        <div class="tabs" role="tablist">
          <button
            type="button"
            class="tab"
            class:active={tab === 'login'}
            onclick={() => switchTab('login')}
          >
            Prihlásiť
          </button>
          <button
            type="button"
            class="tab"
            class:active={tab === 'register'}
            onclick={() => switchTab('register')}
          >
            Registrácia
          </button>
          {#if vaultMeta.mode === 'none'}
            <button
              type="button"
              class="tab"
              class:active={tab === 'local'}
              onclick={() => switchTab('local')}
            >
              Len lokálne
            </button>
          {/if}
        </div>

        <form class="auth-form" onsubmit={handleAuthSubmit}>
          {#if tab === 'login' || tab === 'register'}
            <label class="field">
              <span>Používateľské meno</span>
              <input
                type="text"
                placeholder="napr. milan"
                bind:value={username}
                disabled={busy}
                autocomplete="username"
              />
            </label>
          {/if}

          <label class="field">
            <span>Heslo {tab !== 'login' ? '(min. 8 znakov)' : ''}</span>
            <div class="pw-wrap">
              <input
                type={showPassword ? 'text' : 'password'}
                placeholder="••••••••"
                bind:value={password}
                disabled={busy}
                autocomplete={tab === 'login' ? 'current-password' : 'new-password'}
              />
              <button
                type="button"
                class="pw-toggle"
                onclick={() => (showPassword = !showPassword)}
                title={showPassword ? 'Skryť heslo' : 'Ukázať heslo'}
                aria-label={showPassword ? 'Skryť heslo' : 'Ukázať heslo'}
              >
                {#if showPassword}
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                    <path d="m1 1 22 22" />
                  </svg>
                {:else}
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                {/if}
              </button>
            </div>
          </label>

          {#if tab === 'register' || tab === 'local'}
            <label class="field">
              <span>Potvrdiť heslo</span>
              <div class="pw-wrap">
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  placeholder="••••••••"
                  bind:value={confirmPassword}
                  disabled={busy}
                  autocomplete="new-password"
                />
                <button
                  type="button"
                  class="pw-toggle"
                  onclick={() => (showConfirmPassword = !showConfirmPassword)}
                  title={showConfirmPassword ? 'Skryť heslo' : 'Ukázať heslo'}
                  aria-label={showConfirmPassword ? 'Skryť heslo' : 'Ukázať heslo'}
                >
                  {#if showConfirmPassword}
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                      <path d="m1 1 22 22" />
                    </svg>
                  {:else}
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  {/if}
                </button>
              </div>
            </label>
          {/if}

          {#if tab === 'register'}
            <label class="field">
              <span>Pozývací kód</span>
              <input
                type="text"
                placeholder="Kód od správcu"
                bind:value={inviteCode}
                disabled={busy}
                autocomplete="off"
              />
            </label>
          {/if}

          {#if tab === 'login' || tab === 'register'}
            <div class="server-toggle">
              <button
                type="button"
                class="link-muted"
                onclick={() => (showServerSettings = !showServerSettings)}
              >
                {showServerSettings ? '▾ Skryť adresu servera' : '▸ Server: ' + (apiBaseUrl || vaultMeta.apiBaseUrl)}
              </button>
              {#if showServerSettings}
                <input
                  type="url"
                  class="server-input"
                  placeholder="https://notes.cami.sk"
                  bind:value={apiBaseUrl}
                  disabled={busy}
                />
              {/if}
            </div>
          {/if}

          {#if displayError}
            <p class="error-msg" role="alert">{displayError}</p>
          {/if}

          <button type="submit" class="primary-btn full" disabled={busy}>
            {#if busy}
              Spracúvam a šifrujem…
            {:else if tab === 'login'}
              Prihlásiť sa a synchronizovať
            {:else if tab === 'register'}
              Vytvoriť účet s E2EE
            {:else}
              Zapnúť lokálne E2EE
            {/if}
          </button>
        </form>

        {#if vaultMeta.mode === 'local'}
          <div class="local-footer stack-actions">
            <button type="button" class="secondary-btn full" onclick={onLockNow}>
              Zamknúť lokálny trezor (Ctrl+L)
            </button>
            {#if biometricAvailable && vaultMeta.biometricWrappedMk}
              <button type="button" class="secondary-btn full" onclick={onDisableBiometric}>
                Vypnúť odomykanie ({biometricLabel})
              </button>
            {:else if biometricAvailable}
              {#if !showBioEnroll}
                <button
                  type="button"
                  class="secondary-btn full"
                  onclick={() => {
                    localError = null;
                    onClearError();
                    showBioEnroll = true;
                  }}
                >
                  Zapnúť odomykanie ({biometricLabel})
                </button>
              {:else}
                <form class="bio-enroll-box" onsubmit={handleBioEnrollSubmit}>
                  <p class="bio-enroll-title">Zadaj heslo k trezoru pre aktiváciu ({biometricLabel}):</p>
                  <div class="pw-wrap">
                    <input
                      type={showBioPassword ? 'text' : 'password'}
                      placeholder="Heslo k trezoru"
                      bind:value={bioPassword}
                      disabled={busy}
                      autocomplete="current-password"
                    />
                    <button
                      type="button"
                      class="pw-toggle"
                      onclick={() => (showBioPassword = !showBioPassword)}
                      title={showBioPassword ? 'Skryť heslo' : 'Ukázať heslo'}
                    >
                      {#if showBioPassword}
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                        <path d="m1 1 22 22" />
                      </svg>
                    {:else}
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    {/if}
                    </button>
                  </div>
                  {#if displayError}
                    <p class="error-msg" role="alert">{displayError}</p>
                  {/if}
                  <div class="row-btns">
                    <button
                      type="button"
                      class="secondary-btn"
                      disabled={busy}
                      onclick={() => {
                        showBioEnroll = false;
                        bioPassword = '';
                        localError = null;
                        onClearError();
                      }}
                    >
                      Zrušiť
                    </button>
                    <button type="submit" class="primary-btn" disabled={busy}>
                      {busy ? 'Aktivujem…' : 'Aktivovať'}
                    </button>
                  </div>
                </form>
              {/if}
            {/if}
          </div>
        {/if}
      {/if}

      {#if !pendingRecoveryKey && mainSection === 'account' && isDesktop}
        <label class="autostart-row">
          <div class="autostart-text">
            <span class="autostart-title">Spúšťať pri štarte Windowsu</span>
            <span class="autostart-sub">Otvorí sa potichu ako záložky pri okraji obrazovky</span>
          </div>
          <input
            type="checkbox"
            checked={autostartEnabled}
            onchange={(e) => onToggleAutostart(e.currentTarget.checked)}
          />
        </label>
      {/if}

      {#if !pendingRecoveryKey && mainSection === 'account'}
        <div class="update-card">
          <div class="update-head">
            <div class="autostart-text">
              <span class="autostart-title">Aktualizácie aplikácie</span>
              <span class="autostart-sub">
                Aktuálna verzia: {appVersion ? `v${appVersion}` : '—'}
              </span>
            </div>
            <button
              type="button"
              class="secondary-btn update-check-btn"
              disabled={updateChecking || updateInstalling}
              onclick={onCheckForUpdate}
            >
              {updateChecking ? 'Kontrolujem…' : 'Skontrolovať'}
            </button>
          </div>

          {#if updateInfo?.updateAvailable}
            <div class="update-available-row">
              <span class="update-ver-badge">Dostupná v{updateInfo.latestVersion}</span>
              <button
                type="button"
                class="primary-btn update-install-btn"
                disabled={updateInstalling}
                onclick={onInstallUpdate}
              >
                {#if updateInstalling}
                  {updateProgress !== null ? `Sťahujem… ${updateProgress} %` : 'Sťahujem…'}
                {:else if updateInfo.platform === 'windows'}
                  Stiahnuť a nainštalovať
                {:else}
                  Stiahnuť .apk
                {/if}
              </button>
            </div>
            {#if updateInstalling && updateProgress !== null}
              <div class="update-progress-bar" aria-label="Priebeh sťahovania aktualizácie">
                <div class="update-progress-fill" style="width: {updateProgress}%"></div>
              </div>
            {/if}
          {:else if updateInfo && !updateInfo.updateAvailable}
            <p class="update-ok-msg">Máš najnovšiu verziu ✓</p>
          {/if}

          {#if updateError}
            <p class="error-msg" role="alert">{updateError}</p>
          {/if}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgba(10, 12, 18, 0.55);
    backdrop-filter: blur(2px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 14px;
    z-index: 100;
  }

  .modal {
    width: 100%;
    max-width: 370px;
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    box-shadow: var(--shadow-md);
    overflow: hidden;
  }

  .modal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 14px;
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .modal-head h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 650;
  }

  .close-x {
    width: 26px;
    height: 26px;
    border-radius: var(--radius-sm);
    font-size: 19px;
    line-height: 1;
    color: var(--text-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .close-x:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .section-bar {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    border-bottom: 1px solid var(--border);
    background: var(--bg-app);
    flex-shrink: 0;
  }

  .section-tab {
    padding: 8px 10px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text-muted);
    border-bottom: 2px solid transparent;
  }

  .section-tab:hover {
    color: var(--text-primary);
  }

  .section-tab.active {
    color: var(--accent-text);
    border-bottom-color: var(--accent);
    background: var(--bg-surface);
  }

  .modal-body {
    padding: 14px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .info-text {
    margin: 0;
    font-size: 12.5px;
    line-height: 1.48;
    color: var(--text-secondary);
  }

  .tabs {
    display: flex;
    gap: 3px;
    padding: 3px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
  }

  .tab {
    flex: 1;
    padding: 5px 6px;
    border-radius: 4px;
    font-size: 12px;
    font-weight: 550;
    color: var(--text-secondary);
  }

  .tab.active {
    background: var(--bg-surface);
    color: var(--text-primary);
    box-shadow: var(--shadow-sm);
  }

  .auth-form,
  .reauth-box {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    font-weight: 550;
    color: var(--text-secondary);
  }

  .field input,
  .server-input,
  .reauth-box input {
    height: 34px;
    padding: 0 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-app);
    font-size: 13px;
    color: var(--text-primary);
    user-select: text;
  }

  .field input:focus,
  .server-input:focus,
  .reauth-box input:focus {
    border-color: var(--accent);
    outline: none;
  }

  .server-toggle {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .link-muted {
    align-self: flex-start;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .link-muted:hover {
    color: var(--text-primary);
  }

  .error-msg {
    margin: 0;
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 12px;
    line-height: 1.4;
  }

  .primary-btn,
  .secondary-btn,
  .danger-btn {
    height: 34px;
    padding: 0 12px;
    border-radius: var(--radius-sm);
    font-size: 13px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .primary-btn {
    background: var(--accent);
    color: #ffffff;
  }

  .primary-btn:hover:not(:disabled) {
    background: var(--accent-hover);
  }

  .primary-btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .secondary-btn {
    background: var(--bg-subtle);
    color: var(--text-primary);
    border: 1px solid var(--border);
  }

  .secondary-btn:hover {
    background: var(--bg-hover);
  }

  .danger-btn {
    background: var(--danger);
    color: #ffffff;
  }

  .full {
    width: 100%;
  }

  /* Recovery Key screen */
  .recovery-box {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .key-display {
    padding: 12px;
    border-radius: var(--radius-sm);
    border: 1px dashed var(--accent);
    background: var(--accent-soft);
    color: var(--text-primary);
    font-family: var(--font-mono);
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-align: center;
    word-break: break-all;
    user-select: text;
  }

  .key-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .confirm-check {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: 12.5px;
    color: var(--text-primary);
    cursor: pointer;
  }

  .confirm-check input {
    margin-top: 2px;
    accent-color: var(--accent);
  }

  /* Connected account summary */
  .account-summary {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-app);
    font-size: 12.5px;
  }

  .summary-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
  }

  .summary-row .label {
    color: var(--text-muted);
  }

  .summary-row .value {
    color: var(--text-primary);
    font-weight: 550;
    text-align: right;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .summary-row .mono {
    font-family: var(--font-mono);
    font-size: 11.5px;
  }

  .badge-ok {
    color: var(--success) !important;
  }

  .badge-warn {
    color: var(--pin) !important;
  }

  .badge-err {
    color: var(--danger) !important;
  }

  .disconnected-banner {
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    color: var(--pin);
    font-size: 12px;
    font-weight: 550;
  }

  .pw-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .pw-wrap input {
    width: 100%;
    padding-right: 34px;
  }

  .pw-toggle {
    position: absolute;
    right: 4px;
    width: 28px;
    height: 28px;
    border-radius: 5px;
    color: var(--text-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .pw-toggle:hover {
    color: var(--text-primary);
    background: var(--bg-hover);
  }

  .reauth-box {
    padding: 10px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    border: 1px solid var(--danger);
  }

  .reauth-title {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--danger);
  }

  .bio-enroll-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-app);
    border: 1px solid var(--border);
    text-align: left;
  }

  .bio-enroll-title {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .bio-enroll-box input {
    height: 36px;
    padding: 0 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    font-size: 13.5px;
    color: var(--text-primary);
    user-select: text;
  }

  .bio-enroll-box input:focus {
    border-color: var(--accent);
    outline: none;
  }

  .stack-actions {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  .local-footer,
  .danger-zone {
    padding-top: 10px;
    border-top: 1px solid var(--border);
    text-align: center;
  }

  .link-danger {
    font-size: 12px;
    color: var(--text-muted);
  }

  .link-danger:hover {
    color: var(--danger);
    text-decoration: underline;
  }

  .warn-text {
    margin: 0 0 8px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .row-btns {
    display: flex;
    justify-content: center;
    gap: 8px;
  }

  .autostart-row {
    margin-top: 6px;
    padding: 9px 11px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-app);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    cursor: pointer;
  }

  .autostart-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .autostart-title {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .autostart-sub {
    font-size: 11px;
    color: var(--text-muted);
  }

  .autostart-row input {
    width: 17px;
    height: 17px;
    accent-color: var(--accent);
    flex-shrink: 0;
  }

  .update-card {
    margin-top: 6px;
    padding: 9px 11px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-app);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .update-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .update-check-btn {
    padding: 5px 10px;
    font-size: 12px;
    flex-shrink: 0;
  }

  .update-available-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .update-ver-badge {
    font-size: 12px;
    font-weight: 600;
    color: var(--accent-text);
  }

  .update-install-btn {
    padding: 6px 11px;
    font-size: 12px;
  }

  .update-progress-bar {
    height: 5px;
    border-radius: 999px;
    background: var(--bg-subtle);
    overflow: hidden;
  }

  .update-progress-fill {
    height: 100%;
    background: var(--accent);
    transition: width 0.15s ease;
  }

  .update-ok-msg {
    margin: 0;
    font-size: 12px;
    font-weight: 550;
    color: var(--success);
  }
</style>
