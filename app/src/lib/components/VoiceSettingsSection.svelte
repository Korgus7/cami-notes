<script lang="ts">
  import { onMount } from 'svelte';
  import {
    WHISPER_LANGUAGES,
    WHISPER_MODELS,
    type VoiceSettings,
    type WhisperLanguage,
    type WhisperModelId
  } from '$lib/voice/settings';
  import {
    preloadWhisperModel,
    subscribeWhisperState,
    type WhisperProgress
  } from '$lib/voice/whisperClient';
  import {
    isTtsSupported,
    listTtsVoices,
    speakText,
    stopSpeaking,
    type TtsVoiceOption
  } from '$lib/voice/tts';

  interface Props {
    settings: VoiceSettings;
    onUpdateSettings: (next: VoiceSettings) => void;
  }

  let { settings, onUpdateSettings }: Props = $props();

  let whisperState = $state<WhisperProgress>({ phase: 'idle', model: null, progress: 0 });
  let downloadError = $state<string | null>(null);
  let voices = $state<TtsVoiceOption[]>([]);
  let testingTts = $state(false);

  const selectedModelMeta = $derived(
    WHISPER_MODELS.find((m) => m.id === settings.model) ?? WHISPER_MODELS[1]
  );

  const isSelectedModelReady = $derived(
    whisperState.phase === 'ready' && whisperState.model === settings.model
  );

  const isDownloading = $derived(whisperState.phase === 'downloading');

  onMount(() => {
    const unsub = subscribeWhisperState((s) => {
      whisperState = s;
    });

    const loadVoices = () => {
      voices = listTtsVoices();
    };
    loadVoices();
    if (isTtsSupported()) {
      window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    }

    return () => {
      unsub();
      stopSpeaking();
      if (isTtsSupported()) {
        window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
      }
    };
  });

  async function handlePreloadModel() {
    downloadError = null;
    try {
      await preloadWhisperModel(settings.model);
    } catch (err) {
      downloadError =
        err instanceof Error ? err.message : 'Nepodarilo sa stiahnuť Whisper model.';
    }
  }

  function handleTestTts() {
    if (testingTts) {
      stopSpeaking();
      testingTts = false;
      return;
    }
    speakText('Ahoj! Toto je ukážka čítania poznámky nahlas.', settings, {
      onStart: () => (testingTts = true),
      onEnd: () => (testingTts = false),
      onError: () => (testingTts = false)
    });
  }
</script>

<div class="voice-settings">
  <div class="voice-card">
    <div class="card-title-row">
      <h3>Lokálny Whisper (Reč → Text)</h3>
      {#if isSelectedModelReady}
        <span class="ready-badge">Pripravený ✓</span>
      {/if}
    </div>
    <p class="card-sub">
      Model sa stiahne raz priamo do aplikácie a potom diktovanie beží 100 % lokálne offline (zvuk nikam neodchádza, funguje aj v Tajných poznámkach).
    </p>

    <label class="field">
      <span>Whisper model</span>
      <select
        value={settings.model}
        disabled={isDownloading}
        onchange={(e) =>
          onUpdateSettings({
            ...settings,
            model: e.currentTarget.value as WhisperModelId
          })}
      >
        {#each WHISPER_MODELS as m (m.id)}
          <option value={m.id}>{m.label} ({m.sizeHint})</option>
        {/each}
      </select>
      <span class="field-hint">{selectedModelMeta.note}</span>
    </label>

    <label class="field">
      <span>Jazyk diktovania</span>
      <select
        value={settings.language}
        onchange={(e) =>
          onUpdateSettings({
            ...settings,
            language: e.currentTarget.value as WhisperLanguage
          })}
      >
        {#each WHISPER_LANGUAGES as lang (lang.id)}
          <option value={lang.id}>{lang.label}</option>
        {/each}
      </select>
    </label>

    {#if isDownloading}
      <div class="dl-status">
        <span>Sťahujem {selectedModelMeta.label}… {whisperState.progress} %</span>
        <div class="dl-bar">
          <div class="dl-fill" style="width: {whisperState.progress}%"></div>
        </div>
      </div>
    {:else}
      <button
        type="button"
        class="primary-btn full"
        onclick={() => void handlePreloadModel()}
      >
        {isSelectedModelReady ? 'Model je načítaný ✓' : `Stiahnuť model (${selectedModelMeta.sizeHint})`}
      </button>
    {/if}

    {#if downloadError}
      <p class="error-msg" role="alert">{downloadError}</p>
    {/if}
  </div>

  <div class="voice-card">
    <h3>Čítanie nahlas (Text → Reč)</h3>
    <p class="card-sub">
      Používa vstavaný offline hlas systému Windows / Android. Tlačidlom reproduktora v poznámke prečíta celú poznámku alebo označený text.
    </p>

    {#if isTtsSupported()}
      <label class="field">
        <span>Hlas</span>
        <select
          value={settings.ttsVoiceUri}
          onchange={(e) =>
            onUpdateSettings({
              ...settings,
              ttsVoiceUri: e.currentTarget.value
            })}
        >
          <option value="">Automaticky (Slovenčina / Čeština)</option>
          {#each voices as v (v.uri)}
            <option value={v.uri}>{v.name} ({v.lang})</option>
          {/each}
        </select>
      </label>

      <label class="field">
        <span>Rýchlosť čítania: <strong>{settings.ttsRate.toFixed(1)}×</strong></span>
        <input
          type="range"
          min="0.6"
          max="1.8"
          step="0.1"
          value={settings.ttsRate}
          oninput={(e) =>
            onUpdateSettings({
              ...settings,
              ttsRate: Number(e.currentTarget.value)
            })}
        />
      </label>

      <button type="button" class="secondary-btn full" onclick={handleTestTts}>
        {testingTts ? 'Zastaviť ukážku' : 'Vyskúšať hlas'}
      </button>
    {:else}
      <p class="card-sub">Systémové čítanie nahlas nie je v tomto prostredí dostupné.</p>
    {/if}
  </div>
</div>

<style>
  .voice-settings {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .voice-card {
    padding: 11px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-app);
    display: flex;
    flex-direction: column;
    gap: 9px;
  }

  .card-title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  h3 {
    margin: 0;
    font-size: 13.5px;
    font-weight: 650;
    color: var(--text-primary);
  }

  .ready-badge {
    font-size: 11px;
    font-weight: 650;
    padding: 2px 7px;
    border-radius: 999px;
    background: rgba(22, 163, 74, 0.14);
    color: var(--success);
  }

  .card-sub {
    margin: 0;
    font-size: 12px;
    line-height: 1.45;
    color: var(--text-secondary);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    font-weight: 550;
    color: var(--text-secondary);
  }

  .field select {
    height: 36px;
    padding: 0 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 13px;
  }

  .field input[type='range'] {
    accent-color: var(--accent);
    width: 100%;
  }

  .field-hint {
    font-size: 11.5px;
    font-weight: 400;
    color: var(--text-muted);
  }

  .dl-status {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12px;
    font-weight: 600;
    color: var(--accent-text);
  }

  .dl-bar {
    height: 6px;
    border-radius: 999px;
    background: var(--bg-subtle);
    overflow: hidden;
  }

  .dl-fill {
    height: 100%;
    background: var(--accent);
    transition: width 0.15s ease;
  }

  .primary-btn,
  .secondary-btn {
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    font-size: 12.5px;
    font-weight: 600;
  }

  .primary-btn {
    background: var(--accent);
    color: #ffffff;
  }

  .primary-btn:hover {
    background: var(--accent-hover);
  }

  .secondary-btn {
    background: var(--bg-surface);
    color: var(--text-primary);
    border: 1px solid var(--border);
  }

  .secondary-btn:hover {
    background: var(--bg-hover);
  }

  .full {
    width: 100%;
  }

  .error-msg {
    margin: 0;
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 12px;
  }
</style>
