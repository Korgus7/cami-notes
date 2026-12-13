<script lang="ts">
  import {
    AI_PROVIDERS,
    AI_PROVIDER_LIST,
    type AiKeyStatus,
    type AiProvider,
    type AiSettings
  } from '$lib/ai/types';
  import { deleteAiApiKey, saveAiApiKey, testAiConnection } from '$lib/ai/client';

  interface Props {
    settings: AiSettings;
    keyStatus: AiKeyStatus;
    onUpdateSettings: (next: AiSettings) => void;
    onUpdateKeyStatus: (next: AiKeyStatus) => void;
  }

  let { settings, keyStatus, onUpdateSettings, onUpdateKeyStatus }: Props = $props();

  let apiKeyInput = $state('');
  let showApiKey = $state(false);
  let busy = $state(false);
  let testing = $state(false);
  let feedback = $state<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const providerInfo = $derived(AI_PROVIDERS[settings.provider]);
  const hasCurrentKey = $derived(keyStatus[settings.provider]);
  const aiActive = $derived(settings.enabled && hasCurrentKey);

  function setEnabled(enabled: boolean) {
    feedback = null;
    onUpdateSettings({ ...settings, enabled });
  }

  function setProvider(provider: AiProvider) {
    feedback = null;
    apiKeyInput = '';
    onUpdateSettings({ ...settings, provider });
  }

  function setModel(model: string) {
    onUpdateSettings({
      ...settings,
      models: { ...settings.models, [settings.provider]: model }
    });
  }

  async function handleSaveKey(e: Event) {
    e.preventDefault();
    const trimmed = apiKeyInput.trim();
    if (!trimmed || busy) return;
    busy = true;
    feedback = null;
    try {
      const nextStatus = await saveAiApiKey(settings.provider, trimmed);
      onUpdateKeyStatus(nextStatus);
      apiKeyInput = '';
      if (!settings.enabled) {
        onUpdateSettings({ ...settings, enabled: true });
      }
      feedback = {
        kind: 'ok',
        text: `API kľúč pre ${providerInfo.label} uložený v ${nextStatus.keystore}.`
      };
    } catch (err) {
      feedback = {
        kind: 'error',
        text: err instanceof Error ? err.message : String(err)
      };
    } finally {
      busy = false;
    }
  }

  async function handleDeleteKey() {
    if (busy) return;
    busy = true;
    feedback = null;
    try {
      const nextStatus = await deleteAiApiKey(settings.provider);
      onUpdateKeyStatus(nextStatus);
      feedback = {
        kind: 'ok',
        text: `API kľúč pre ${providerInfo.label} bol odstránený.`
      };
    } catch (err) {
      feedback = {
        kind: 'error',
        text: err instanceof Error ? err.message : String(err)
      };
    } finally {
      busy = false;
    }
  }

  async function handleTestConnection() {
    if (testing || !hasCurrentKey) return;
    testing = true;
    feedback = null;
    try {
      const res = await testAiConnection(settings);
      feedback = {
        kind: 'ok',
        text: `Pripojenie funguje (${res.model}): „${res.text.slice(0, 40)}“`
      };
    } catch (err) {
      feedback = {
        kind: 'error',
        text: err instanceof Error ? err.message : String(err)
      };
    } finally {
      testing = false;
    }
  }
</script>

<div class="ai-settings">
  <label class="toggle-card">
    <div class="toggle-text">
      <span class="toggle-title">Povoliť AI doplnok</span>
      <span class="toggle-sub">
        {#if aiActive}
          Aktívne ({providerInfo.label} · {settings.models[settings.provider]})
        {:else if settings.enabled && !hasCurrentKey}
          Zapnuté, ale chýba API kľúč – AI prvky sú zatiaľ skryté
        {:else}
          Vypnuté – všetky AI prvky sú v rozhraní skryté
        {/if}
      </span>
    </div>
    <input
      type="checkbox"
      class="switch"
      checked={settings.enabled}
      onchange={(e) => setEnabled(e.currentTarget.checked)}
    />
  </label>

  <div class="section">
    <span class="field-label">Poskytovateľ (vlastný API kľúč)</span>
    <div class="provider-tabs" role="tablist">
      {#each AI_PROVIDER_LIST as item (item.id)}
        <button
          type="button"
          class="provider-tab"
          class:active={settings.provider === item.id}
          onclick={() => setProvider(item.id)}
        >
          <span>{item.label}</span>
          {#if keyStatus[item.id]}
            <span class="key-dot" title="Kľúč je uložený">✓</span>
          {/if}
        </button>
      {/each}
    </div>
  </div>

  <form class="section" onsubmit={handleSaveKey}>
    <div class="label-row">
      <span class="field-label">API kľúč pre {providerInfo.label}</span>
      {#if hasCurrentKey}
        <span class="saved-badge">Uložený ✓</span>
      {/if}
    </div>

    <div class="key-row">
      <div class="key-input-wrap">
        <input
          type={showApiKey ? 'text' : 'password'}
          class="text-input mono"
          placeholder={hasCurrentKey ? 'Zadať nový kľúč na prepísanie…' : providerInfo.keyPlaceholder}
          bind:value={apiKeyInput}
          disabled={busy}
          autocomplete="off"
        />
        <button
          type="button"
          class="key-eye"
          onclick={() => (showApiKey = !showApiKey)}
          title={showApiKey ? 'Skryť kľúč' : 'Ukázať kľúč'}
        >
          {#if showApiKey}
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
              <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
              <path d="m1 1 22 22" />
            </svg>
          {:else}
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          {/if}
        </button>
      </div>
      <button type="submit" class="save-btn" disabled={busy || !apiKeyInput.trim()}>
        Uložiť
      </button>
    </div>

    <div class="key-meta">
      <span class="hint">Uložené bezpečne v {keyStatus.keystore}.</span>
      {#if hasCurrentKey}
        <button type="button" class="delete-link" disabled={busy} onclick={handleDeleteKey}>
          Zmazať kľúč
        </button>
      {/if}
    </div>
  </form>

  <div class="section">
    <span class="field-label">Model</span>
    <input
      type="text"
      class="text-input mono"
      value={settings.models[settings.provider]}
      oninput={(e) => setModel(e.currentTarget.value)}
      placeholder={providerInfo.defaultModel}
      spellcheck="false"
    />
    <div class="presets">
      {#each providerInfo.presets as preset (preset)}
        <button
          type="button"
          class="preset-chip"
          class:active={settings.models[settings.provider] === preset}
          onclick={() => setModel(preset)}
        >
          {preset}
        </button>
      {/each}
    </div>
  </div>

  {#if hasCurrentKey}
    <button
      type="button"
      class="test-btn"
      disabled={testing}
      onclick={handleTestConnection}
    >
      {testing ? 'Testujem spojenie…' : 'Otestovať API kľúč'}
    </button>
  {/if}

  {#if feedback}
    <p class="feedback" class:ok={feedback.kind === 'ok'} class:error={feedback.kind === 'error'}>
      {feedback.text}
    </p>
  {/if}

  <p class="privacy-note">
    Obsah poznámky sa na AI API odošle iba vtedy, keď priamo spustíš AI akciu alebo pošleš správu v AI chate.
  </p>
</div>

<style>
  .ai-settings {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .toggle-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-app);
    cursor: pointer;
  }

  .toggle-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .toggle-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .toggle-sub {
    font-size: 11.5px;
    color: var(--text-muted);
    line-height: 1.35;
  }

  .switch {
    width: 18px;
    height: 18px;
    accent-color: var(--accent);
    flex-shrink: 0;
    cursor: pointer;
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .label-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .field-label {
    font-size: 12px;
    font-weight: 550;
    color: var(--text-secondary);
  }

  .saved-badge {
    font-size: 11px;
    font-weight: 600;
    color: var(--success);
  }

  .provider-tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    padding: 3px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
  }

  .provider-tab {
    padding: 5px 6px;
    border-radius: 4px;
    font-size: 12px;
    font-weight: 550;
    color: var(--text-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
  }

  .provider-tab.active {
    background: var(--bg-surface);
    color: var(--text-primary);
    box-shadow: var(--shadow-sm);
  }

  .key-dot {
    color: var(--success);
    font-weight: 700;
    font-size: 11px;
  }

  .key-row {
    display: flex;
    gap: 6px;
  }

  .key-input-wrap {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
  }

  .key-input-wrap .text-input {
    width: 100%;
    padding-right: 32px;
  }

  .key-eye {
    position: absolute;
    right: 4px;
    width: 26px;
    height: 26px;
    border-radius: 5px;
    color: var(--text-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .key-eye:hover {
    color: var(--text-primary);
    background: var(--bg-hover);
  }

  .text-input {
    flex: 1;
    min-width: 0;
    height: 34px;
    padding: 0 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-app);
    font-size: 12.5px;
    color: var(--text-primary);
    user-select: text;
  }

  .text-input.mono {
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .text-input:focus {
    border-color: var(--accent);
    outline: none;
  }

  .save-btn {
    height: 34px;
    padding: 0 12px;
    border-radius: var(--radius-sm);
    background: var(--accent);
    color: #ffffff;
    font-size: 12.5px;
    font-weight: 600;
    flex-shrink: 0;
  }

  .save-btn:hover:not(:disabled) {
    background: var(--accent-hover);
  }

  .save-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .key-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .hint {
    font-size: 11px;
    color: var(--text-muted);
  }

  .delete-link {
    font-size: 11.5px;
    color: var(--danger);
    font-weight: 550;
  }

  .delete-link:hover {
    text-decoration: underline;
  }

  .presets {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 2px;
  }

  .preset-chip {
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-family: var(--font-mono);
    background: var(--bg-subtle);
    color: var(--text-secondary);
    border: 1px solid transparent;
  }

  .preset-chip.active {
    background: var(--accent-soft);
    color: var(--accent-text);
    border-color: var(--accent);
  }

  .test-btn {
    height: 33px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    color: var(--text-primary);
    font-size: 12.5px;
    font-weight: 600;
  }

  .test-btn:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  .test-btn:disabled {
    opacity: 0.6;
    cursor: wait;
  }

  .feedback {
    margin: 0;
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    line-height: 1.4;
  }

  .feedback.ok {
    background: rgba(22, 163, 74, 0.12);
    color: var(--success);
  }

  .feedback.error {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .privacy-note {
    margin: 0;
    font-size: 11.5px;
    line-height: 1.45;
    color: var(--text-muted);
  }
</style>
