<script lang="ts">
  import { onMount } from 'svelte';
  import {
    ELEVENLABS_MODELS,
    PIPER_VOICES,
    WHISPER_LANGUAGES,
    WHISPER_MODELS,
    type ElevenLabsModelId,
    type PiperVoiceId,
    type TtsEngine,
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
    checkPiperVoiceCached,
    preloadPiperVoice,
    subscribePiperState,
    type PiperProgress
  } from '$lib/voice/piperClient';
  import {
    DEFAULT_ELEVENLABS_VOICES,
    deleteElevenLabsApiKey,
    getElevenLabsKeyStatus,
    listElevenLabsVoices,
    saveElevenLabsApiKey,
    type ElevenLabsKeyStatus,
    type ElevenLabsVoice
  } from '$lib/voice/elevenlabsClient';
  import {
    isSystemTtsSupported,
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
  let piperState = $state<PiperProgress>({
    phase: 'idle',
    voiceId: null,
    progress: 0,
    cachedVoices: {}
  });
  let piperError = $state<string | null>(null);
  let elStatus = $state<ElevenLabsKeyStatus>({
    configured: false,
    keystore: 'Windows Credential Manager'
  });
  let elKeyDraft = $state('');
  let elKeyBusy = $state(false);
  let elVoices = $state<ElevenLabsVoice[]>([...DEFAULT_ELEVENLABS_VOICES]);
  let elVoicesLoading = $state(false);
  let voices = $state<TtsVoiceOption[]>([]);
  let testingTts = $state(false);
  let ttsLoading = $state(false);

  const selectedModelMeta = $derived(
    WHISPER_MODELS.find((m) => m.id === settings.model) ?? WHISPER_MODELS[1]
  );

  const selectedPiperMeta = $derived(
    PIPER_VOICES.find((v) => v.id === settings.piperVoice) ?? PIPER_VOICES[0]
  );

  const selectedElModelMeta = $derived(
    ELEVENLABS_MODELS.find((m) => m.id === settings.elevenLabsModel) ?? ELEVENLABS_MODELS[0]
  );

  const isSelectedModelReady = $derived(
    whisperState.phase === 'ready' && whisperState.model === settings.model
  );

  const isDownloading = $derived(whisperState.phase === 'downloading');

  const isPiperReady = $derived(
    (piperState.phase === 'ready' && piperState.voiceId === settings.piperVoice) ||
      Boolean(piperState.cachedVoices[settings.piperVoice])
  );

  const isPiperDownloading = $derived(piperState.phase === 'downloading');

  onMount(() => {
    const unsubWhisper = subscribeWhisperState((s) => {
      whisperState = s;
    });
    const unsubPiper = subscribePiperState((s) => {
      piperState = s;
    });

    for (const pv of PIPER_VOICES) {
      checkPiperVoiceCached(pv.id);
    }

    void getElevenLabsKeyStatus()
      .then((st) => {
        elStatus = st;
        if (st.configured) {
          void handleRefreshElVoices(true);
        }
      })
      .catch(() => {});

    const loadVoices = () => {
      voices = listTtsVoices();
    };
    loadVoices();
    if (isSystemTtsSupported()) {
      window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    }

    return () => {
      unsubWhisper();
      unsubPiper();
      stopSpeaking();
      if (isSystemTtsSupported()) {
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

  async function handlePreloadPiper() {
    piperError = null;
    try {
      await preloadPiperVoice(settings.piperVoice);
    } catch (err) {
      piperError =
        err instanceof Error ? err.message : 'Nepodarilo sa stiahnuť lokálny Piper hlas.';
    }
  }

  async function handleSaveElKey() {
    if (!elKeyDraft.trim() || elKeyBusy) return;
    elKeyBusy = true;
    piperError = null;
    try {
      elStatus = await saveElevenLabsApiKey(elKeyDraft.trim());
      elKeyDraft = '';
      await handleRefreshElVoices(true);
    } catch (err) {
      piperError =
        err instanceof Error ? err.message : 'Nepodarilo sa uložiť ElevenLabs API kľúč.';
    } finally {
      elKeyBusy = false;
    }
  }

  async function handleDeleteElKey() {
    if (elKeyBusy) return;
    elKeyBusy = true;
    piperError = null;
    try {
      elStatus = await deleteElevenLabsApiKey();
      elVoices = [...DEFAULT_ELEVENLABS_VOICES];
    } catch (err) {
      piperError =
        err instanceof Error ? err.message : 'Nepodarilo sa zmazať ElevenLabs API kľúč.';
    } finally {
      elKeyBusy = false;
    }
  }

  async function handleRefreshElVoices(silent = false) {
    if (elVoicesLoading) return;
    elVoicesLoading = true;
    if (!silent) piperError = null;
    try {
      const remote = await listElevenLabsVoices();
      if (remote.length > 0) {
        elVoices = remote;
        if (!remote.some((v) => v.voiceId === settings.elevenLabsVoiceId)) {
          onUpdateSettings({
            ...settings,
            elevenLabsVoiceId: remote[0].voiceId
          });
        }
      }
    } catch (err) {
      if (!silent) {
        piperError =
          err instanceof Error ? err.message : 'Nepodarilo sa načítať hlasy z ElevenLabs.';
      }
    } finally {
      elVoicesLoading = false;
    }
  }

  function handleTestTts() {
    piperError = null;
    if (testingTts) {
      stopSpeaking();
      testingTts = false;
      ttsLoading = false;
      return;
    }
    const sample =
      settings.piperVoice === 'en_US-amy-medium' && settings.ttsEngine === 'piper'
        ? 'Hello! This is a preview of the local offline neural voice.'
        : settings.piperVoice === 'cs_CZ-jirka-medium' && settings.ttsEngine === 'piper'
          ? 'Ahoj! Toto je ukázka čtení poznámky přirozeným lokálním hlasem.'
          : 'Ahoj! Toto je ukážka čítania poznámky prirodzeným slovenským hlasom.';
    speakText(sample, settings, {
      onStart: () => (testingTts = true),
      onLoadingChange: (loading) => (ttsLoading = loading),
      onEnd: () => {
        testingTts = false;
        ttsLoading = false;
      },
      onError: (msg) => {
        testingTts = false;
        ttsLoading = false;
        piperError = msg;
      }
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
      Model sa stiahne raz priamo do aplikácie a potom diktovanie beží 100 % lokálne offline s automatickým prepisom pri pauze.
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
    <div class="card-title-row">
      <h3>Čítanie nahlas (Text → Reč)</h3>
      {#if settings.ttsEngine === 'piper' && isPiperReady}
        <span class="ready-badge">Stiahnutý ✓</span>
      {:else if settings.ttsEngine === 'elevenlabs' && elStatus.configured}
        <span class="ready-badge">API kľúč uložený ✓</span>
      {/if}
    </div>
    <p class="card-sub">
      {#if settings.ttsEngine === 'elevenlabs'}
        <strong>ElevenLabs</strong> prináša najprirodzenejší ľudský hlas v slovenčine. Kľúč sa ukladá bezpečne do <em>{elStatus.keystore}</em>. Tajné poznámky sa vždy čítajú iba lokálne.
      {:else if settings.ttsEngine === 'piper'}
        Lokálny neurónový hlas <strong>Piper</strong> sa stiahne raz a číta 100 % offline (aj Tajné poznámky).
      {:else}
        Používa vstavaný offline hlas systému Windows / Android.
      {/if}
    </p>

    <label class="field">
      <span>Režim hlasu</span>
      <select
        value={settings.ttsEngine}
        disabled={isPiperDownloading}
        onchange={(e) => {
          stopSpeaking();
          testingTts = false;
          ttsLoading = false;
          piperError = null;
          onUpdateSettings({
            ...settings,
            ttsEngine: e.currentTarget.value as TtsEngine
          });
        }}
      >
        <option value="elevenlabs">ElevenLabs (najvyššia kvalita, online)</option>
        <option value="piper">Lokálny neurónový hlas – Piper (100 % offline)</option>
        <option value="system">Systémový hlas (Windows / Android)</option>
      </select>
    </label>

    {#if settings.ttsEngine === 'elevenlabs'}
      <div class="field">
        <span>ElevenLabs API kľúč</span>
        {#if elStatus.configured}
          <div class="key-saved-row">
            <span class="key-saved-text">Uložený bezpečne ({elStatus.keystore})</span>
            <button
              type="button"
              class="danger-mini-btn"
              disabled={elKeyBusy}
              onclick={() => void handleDeleteElKey()}
            >
              Odstrániť
            </button>
          </div>
        {:else}
          <div class="key-input-row">
            <input
              type="password"
              class="key-input"
              placeholder="sk_..."
              bind:value={elKeyDraft}
              onkeydown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSaveElKey();
                }
              }}
            />
            <button
              type="button"
              class="primary-btn"
              disabled={elKeyBusy || !elKeyDraft.trim()}
              onclick={() => void handleSaveElKey()}
            >
              {elKeyBusy ? 'Ukladám…' : 'Uložiť'}
            </button>
          </div>
          <span class="field-hint">Získaš zadarmo na elevenlabs.io → Developers → API Keys (10 000 znakov / mesiac).</span>
        {/if}
      </div>

      <label class="field">
        <span>Model ElevenLabs</span>
        <select
          value={settings.elevenLabsModel}
          onchange={(e) =>
            onUpdateSettings({
              ...settings,
              elevenLabsModel: e.currentTarget.value as ElevenLabsModelId
            })}
        >
          {#each ELEVENLABS_MODELS as m (m.id)}
            <option value={m.id}>{m.label}</option>
          {/each}
        </select>
        <span class="field-hint">{selectedElModelMeta.note}</span>
      </label>

      <div class="field">
        <div class="label-inline">
          <span>Hlas</span>
          {#if elStatus.configured}
            <button
              type="button"
              class="link-btn"
              disabled={elVoicesLoading}
              onclick={() => void handleRefreshElVoices(false)}
            >
              {elVoicesLoading ? 'Načítavam…' : 'Obnoviť moje hlasy'}
            </button>
          {/if}
        </div>
        <select
          value={settings.elevenLabsVoiceId}
          onchange={(e) =>
            onUpdateSettings({
              ...settings,
              elevenLabsVoiceId: e.currentTarget.value
            })}
        >
          {#each elVoices as ev (ev.voiceId)}
            <option value={ev.voiceId}>
              {ev.name}{ev.accent && !ev.name.includes('(') ? ` (${ev.accent})` : ''}
            </option>
          {/each}
        </select>
        <span class="field-hint">Ak si na elevenlabs.io pridáš vlastný slovenský hlas do knižnice, klikni „Obnoviť moje hlasy“.</span>
      </div>
    {:else if settings.ttsEngine === 'piper'}
      <label class="field">
        <span>Neurónový hlas</span>
        <select
          value={settings.piperVoice}
          disabled={isPiperDownloading}
          onchange={(e) => {
            stopSpeaking();
            testingTts = false;
            onUpdateSettings({
              ...settings,
              piperVoice: e.currentTarget.value as PiperVoiceId
            });
          }}
        >
          {#each PIPER_VOICES as pv (pv.id)}
            <option value={pv.id}>{pv.label} ({pv.sizeHint})</option>
          {/each}
        </select>
        <span class="field-hint">{selectedPiperMeta.note}</span>
      </label>

      {#if isPiperDownloading}
        <div class="dl-status">
          <span>Sťahujem {selectedPiperMeta.label}… {piperState.progress} %</span>
          <div class="dl-bar">
            <div class="dl-fill" style="width: {piperState.progress}%"></div>
          </div>
        </div>
      {:else}
        <button
          type="button"
          class="primary-btn full"
          onclick={() => void handlePreloadPiper()}
        >
          {isPiperReady
            ? 'Hlas je stiahnutý ✓'
            : `Stiahnuť hlas (${selectedPiperMeta.sizeHint})`}
        </button>
      {/if}
    {:else if isSystemTtsSupported()}
      <label class="field">
        <span>Systémový hlas</span>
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
    {:else}
      <p class="card-sub">Systémové čítanie nahlas nie je v tomto prostredí dostupné.</p>
    {/if}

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
      {#if testingTts}
        {piperState.phase === 'downloading'
          ? `Sťahujem hlas… ${piperState.progress} %`
          : piperState.phase === 'synthesizing' || ttsLoading
            ? 'Generujem hlas… (Zastaviť)'
            : 'Zastaviť ukážku'}
      {:else}
        Vyskúšať hlas
      {/if}
    </button>

    {#if piperError}
      <p class="error-msg" role="alert">{piperError}</p>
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

  .field select,
  .key-input {
    height: 36px;
    padding: 0 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 13px;
  }

  .key-input-row {
    display: flex;
    gap: 6px;
  }

  .key-input {
    flex: 1;
    min-width: 0;
  }

  .key-saved-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
  }

  .key-saved-text {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .danger-mini-btn {
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    font-size: 11.5px;
    font-weight: 600;
    color: var(--danger);
    background: var(--danger-soft);
  }

  .label-inline {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .link-btn {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--accent-text);
  }

  .link-btn:hover {
    text-decoration: underline;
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
