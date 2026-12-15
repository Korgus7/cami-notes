<script lang="ts">
  import type { VaultMeta } from '$lib/types';

  interface Props {
    vaultMeta: VaultMeta;
    busy: boolean;
    error: string | null;
    biometricAvailable: boolean;
    biometricLabel: string;
    canRememberDevice: boolean;
    onUnlockPassword: (
      password: string,
      enrollBiometric: boolean,
      rememberDevice: boolean
    ) => void;
    onUnlockRecovery: (recoveryKey: string) => void;
    onUnlockBiometric: () => void;
    onResetVault: () => void;
  }

  let {
    vaultMeta,
    busy,
    error,
    biometricAvailable,
    biometricLabel,
    canRememberDevice,
    onUnlockPassword,
    onUnlockRecovery,
    onUnlockBiometric,
    onResetVault
  }: Props = $props();

  let method = $state<'password' | 'recovery'>('password');
  let password = $state('');
  let showPassword = $state(false);
  let recoveryKey = $state('');
  let enrollBiometric = $state(true);
  let rememberDevice = $state(true);
  let confirmReset = $state(false);

  const hasRecovery = $derived(
    Boolean(vaultMeta.recoveryWrappedMkCt && vaultMeta.recoveryWrappedMkIv)
  );
  const canUseBiometric = $derived(
    biometricAvailable && Boolean(vaultMeta.biometricWrappedMk)
  );

  function handleSubmit(e: Event) {
    e.preventDefault();
    if (busy) return;
    if (method === 'password') {
      if (!password) return;
      onUnlockPassword(
        password,
        biometricAvailable && !vaultMeta.biometricWrappedMk && enrollBiometric,
        canRememberDevice && rememberDevice
      );
    } else {
      if (!recoveryKey.trim()) return;
      onUnlockRecovery(recoveryKey.trim());
    }
  }
</script>

<div class="unlock-wrap">
  <div class="unlock-card">
    <div class="shield-badge" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
    </div>

    <h1>Trezor je zamknutý</h1>
    <p class="subtitle">
      {#if vaultMeta.username}
        Účet <strong>@{vaultMeta.username}</strong> · E2EE (AES-GCM 256)
      {:else}
        Lokálny šifrovaný trezor · E2EE (AES-GCM 256)
      {/if}
    </p>

    {#if canUseBiometric}
      <button
        type="button"
        class="bio-btn"
        disabled={busy}
        onclick={onUnlockBiometric}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4" />
          <path d="M14 13.12c0 2.38 0 6.38-1 8.88" />
          <path d="M17.29 21.02c.12-.6.43-2.3.5-3.02" />
          <path d="M2 12a10 10 0 0 1 18-6" />
          <path d="M2 16h.01" />
          <path d="M21.8 16c.2-2 .131-5.354 0-6" />
          <path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2" />
          <path d="M8.65 22c.21-.66.45-1.32.57-2" />
          <path d="M9 6.8a6 6 0 0 1 9 5.2v2" />
        </svg>
        <span>Odomknúť ({biometricLabel})</span>
      </button>

      <div class="divider"><span>alebo heslom</span></div>
    {/if}

    {#if hasRecovery}
      <div class="method-tabs" role="tablist">
        <button
          type="button"
          class="method-tab"
          class:active={method === 'password'}
          onclick={() => (method = 'password')}
        >
          Heslo
        </button>
        <button
          type="button"
          class="method-tab"
          class:active={method === 'recovery'}
          onclick={() => (method = 'recovery')}
        >
          Záložný kľúč
        </button>
      </div>
    {/if}

    <form class="unlock-form" onsubmit={handleSubmit}>
      {#if method === 'password'}
        <label class="field">
          <span>Heslo</span>
          <div class="pw-wrap">
            <!-- svelte-ignore a11y_autofocus -->
            <input
              type={showPassword ? 'text' : 'password'}
              placeholder="Zadaj svoje heslo…"
              bind:value={password}
              disabled={busy}
              autofocus={!canUseBiometric}
              autocomplete="current-password"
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

        {#if biometricAvailable && !vaultMeta.biometricWrappedMk}
          <label class="bio-opt">
            <input type="checkbox" bind:checked={enrollBiometric} />
            <span>Zapnúť odomykanie ({biometricLabel})</span>
          </label>
        {/if}

        {#if canRememberDevice}
          <label class="bio-opt">
            <input type="checkbox" bind:checked={rememberDevice} />
            <span>Na tomto počítači odomykať automaticky</span>
          </label>
        {/if}
      {:else}
        <label class="field">
          <span>Záložný kľúč (Recovery Key)</span>
          <!-- svelte-ignore a11y_autofocus -->
          <input
            type="text"
            class="mono-input"
            placeholder="XXXX-XXXX-XXXX-XXXX-…"
            bind:value={recoveryKey}
            disabled={busy}
            autofocus
            spellcheck="false"
            autocomplete="off"
          />
        </label>
      {/if}

      {#if error}
        <p class="error-msg" role="alert">{error}</p>
      {/if}

      <button type="submit" class="submit-btn" disabled={busy}>
        {#if busy}
          Odomykám…
        {:else if method === 'password'}
          Odomknúť poznámky
        {:else}
          Odomknúť záložným kľúčom
        {/if}
      </button>
    </form>

    <div class="reset-area">
      {#if !confirmReset}
        <button type="button" class="link-btn" onclick={() => (confirmReset = true)}>
          Resetovať lokálny trezor…
        </button>
      {:else}
        <p class="reset-warn">
          Zmaže lokálne uložené zašifrované dáta v tomto zariadení (poznámky na serveri ostanú).
        </p>
        <div class="reset-btns">
          <button type="button" class="secondary-btn" onclick={() => (confirmReset = false)}>
            Zrušiť
          </button>
          <button type="button" class="danger-btn" onclick={onResetVault}>
            Áno, resetovať
          </button>
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .unlock-wrap {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px 16px;
    overflow-y: auto;
    background: var(--bg-app);
  }

  .unlock-card {
    width: 100%;
    max-width: 340px;
    padding: 24px 20px 18px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    box-shadow: var(--shadow-sm);
    text-align: center;
  }

  .shield-badge {
    width: 50px;
    height: 50px;
    margin: 0 auto 12px;
    border-radius: 14px;
    background: var(--accent-soft);
    color: var(--accent-text);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  h1 {
    margin: 0 0 4px;
    font-size: 17px;
    font-weight: 650;
  }

  .subtitle {
    margin: 0 0 16px;
    font-size: 12.5px;
    color: var(--text-secondary);
  }

  .bio-btn {
    width: 100%;
    min-height: 44px;
    padding: 8px 14px;
    border-radius: var(--radius-sm);
    background: var(--accent);
    color: #ffffff;
    font-size: 14px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
  }

  .bio-btn:hover:not(:disabled) {
    background: var(--accent-hover);
  }

  .divider {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 14px 0;
    color: var(--text-muted);
    font-size: 11.5px;
  }

  .divider::before,
  .divider::after {
    content: '';
    flex: 1;
    height: 1px;
    background: var(--border);
  }

  .method-tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    padding: 3px;
    margin-bottom: 14px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
  }

  .method-tab {
    padding: 6px 8px;
    border-radius: 4px;
    font-size: 12.5px;
    font-weight: 550;
    color: var(--text-secondary);
  }

  .method-tab.active {
    background: var(--bg-surface);
    color: var(--text-primary);
    box-shadow: var(--shadow-sm);
  }

  .unlock-form {
    display: flex;
    flex-direction: column;
    gap: 12px;
    text-align: left;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12px;
    font-weight: 550;
    color: var(--text-secondary);
  }

  .field input {
    height: 38px;
    padding: 0 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-app);
    font-size: 14px;
    color: var(--text-primary);
    user-select: text;
  }

  .field input:focus {
    border-color: var(--accent);
    outline: none;
  }

  .pw-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .pw-wrap input {
    width: 100%;
    padding-right: 36px;
  }

  .pw-toggle {
    position: absolute;
    right: 6px;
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

  .mono-input {
    font-family: var(--font-mono);
    letter-spacing: 0.04em;
    font-size: 12.5px;
  }

  .bio-opt {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12.5px;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .bio-opt input {
    accent-color: var(--accent);
    width: 16px;
    height: 16px;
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

  .submit-btn {
    height: 38px;
    border-radius: var(--radius-sm);
    background: var(--accent);
    color: #ffffff;
    font-size: 13.5px;
    font-weight: 600;
  }

  .submit-btn:hover:not(:disabled) {
    background: var(--accent-hover);
  }

  .submit-btn:disabled {
    opacity: 0.65;
    cursor: wait;
  }

  .reset-area {
    margin-top: 16px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }

  .link-btn {
    font-size: 12px;
    color: var(--text-muted);
  }

  .link-btn:hover {
    color: var(--danger);
    text-decoration: underline;
  }

  .reset-warn {
    margin: 0 0 10px;
    font-size: 12px;
    color: var(--text-secondary);
    line-height: 1.4;
  }

  .reset-btns {
    display: flex;
    justify-content: center;
    gap: 8px;
  }

  .secondary-btn,
  .danger-btn {
    padding: 6px 12px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    font-weight: 600;
  }

  .secondary-btn {
    background: var(--bg-subtle);
    color: var(--text-primary);
  }

  .danger-btn {
    background: var(--danger);
    color: #ffffff;
  }
</style>
