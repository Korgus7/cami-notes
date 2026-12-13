import type { VoiceSettings } from '$lib/voice/settings';
import { synthesizeWithPiper } from '$lib/voice/piperClient';
import { synthesizeWithElevenLabs } from '$lib/voice/elevenlabsClient';

export interface TtsVoiceOption {
  uri: string;
  name: string;
  lang: string;
}

export function isSystemTtsSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function isTtsSupported(): boolean {
  return typeof window !== 'undefined';
}

export function listTtsVoices(): TtsVoiceOption[] {
  if (!isSystemTtsSupported()) return [];
  const voices = window.speechSynthesis.getVoices();
  const sorted = [...voices].sort((a, b) => {
    const score = (v: SpeechSynthesisVoice) => {
      const lang = v.lang.toLowerCase();
      const naturalBonus = /natural|neural|online/i.test(v.name) ? 0 : 1;
      if (lang.startsWith('sk')) return naturalBonus;
      if (lang.startsWith('cs')) return 2 + naturalBonus;
      if (lang.startsWith('en')) return 4 + naturalBonus;
      return 6 + naturalBonus;
    };
    return score(a) - score(b) || a.name.localeCompare(b.name, 'sk');
  });
  return sorted.map((v) => ({
    uri: v.voiceURI,
    name: v.name,
    lang: v.lang
  }));
}

function pickBestVoice(preferredUri: string): SpeechSynthesisVoice | null {
  if (!isSystemTtsSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return null;
  if (preferredUri) {
    const exact = voices.find((v) => v.voiceURI === preferredUri);
    if (exact) return exact;
  }
  const rank = (v: SpeechSynthesisVoice) => {
    const lang = v.lang.toLowerCase();
    const isNatural = /natural|neural|online/i.test(v.name);
    if (lang.startsWith('sk') && isNatural) return 0;
    if (lang.startsWith('sk')) return 1;
    if (lang.startsWith('cs') && isNatural) return 2;
    if (lang.startsWith('cs')) return 3;
    if (v.default) return 4;
    return 5;
  };
  return [...voices].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

/**
 * Strips Markdown formatting so read-aloud sounds natural without reading asterisks or hashes.
 */
export function markdownToSpeechText(title: string, markdown: string): string {
  const cleanBody = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, '')
    .replace(/^\s*[-*+>]\s+/gm, '')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const cleanTitle = title.trim();
  if (cleanTitle && cleanBody) {
    return `${cleanTitle}. ${cleanBody}`;
  }
  return cleanTitle || cleanBody;
}

/**
 * Splits long text into natural sentence chunks (~220 chars) for fast first-audio latency.
 */
function splitIntoChunks(text: string, maxLen = 220): string[] {
  const sentences = text
    .split(/(?<=[.!?;\n])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let buf = '';

  for (const s of sentences) {
    if (buf && buf.length + s.length + 1 > maxLen) {
      chunks.push(buf);
      buf = s;
    } else {
      buf = buf ? `${buf} ${s}` : s;
    }
    while (buf.length > maxLen) {
      let cut = buf.lastIndexOf(' ', maxLen);
      if (cut < 40) cut = maxLen;
      chunks.push(buf.slice(0, cut).trim());
      buf = buf.slice(cut).trim();
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}

let activeRunId = 0;
let activeAudio: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;

function cleanupActiveAudio(): void {
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.src = '';
    } catch {
      // ignore
    }
    activeAudio = null;
  }
  if (activeAudioUrl) {
    try {
      URL.revokeObjectURL(activeAudioUrl);
    } catch {
      // ignore
    }
    activeAudioUrl = null;
  }
}

export function stopSpeaking(): void {
  activeRunId++;
  cleanupActiveAudio();
  if (isSystemTtsSupported()) {
    window.speechSynthesis.cancel();
  }
}

function playAudioBuffer(
  buf: ArrayBuffer,
  mimeType: string,
  runId: number,
  playbackRate = 1.0
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (runId !== activeRunId || buf.byteLength === 0) {
      resolve();
      return;
    }

    cleanupActiveAudio();
    const blob = new Blob([buf], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.playbackRate = playbackRate;
    activeAudio = audio;
    activeAudioUrl = url;

    const finish = () => {
      if (activeAudio === audio) {
        cleanupActiveAudio();
      }
      resolve();
    };

    audio.onended = finish;
    audio.onerror = () => {
      if (activeAudio === audio) {
        cleanupActiveAudio();
      }
      reject(new Error('Nepodarilo sa prehrať vygenerovaný zvuk.'));
    };

    audio.play().catch((err) => {
      if (activeAudio === audio) {
        cleanupActiveAudio();
      }
      reject(err instanceof Error ? err : new Error('Prehrávanie zvuku zlyhalo.'));
    });
  });
}

function playWavBuffer(wav: ArrayBuffer, runId: number): Promise<void> {
  if (wav.byteLength <= 44) return Promise.resolve();
  return playAudioBuffer(wav, 'audio/wav', runId);
}

async function speakWithElevenLabs(
  trimmed: string,
  settings: VoiceSettings,
  runId: number,
  callbacks?: {
    onStart?: () => void;
    onLoadingChange?: (loading: boolean) => void;
    onEnd?: () => void;
    onError?: (message: string) => void;
  }
): Promise<void> {
  const chunks = splitIntoChunks(trimmed, 750);
  if (chunks.length === 0) {
    callbacks?.onEnd?.();
    return;
  }

  callbacks?.onStart?.();
  callbacks?.onLoadingChange?.(true);

  const apiSpeed = Math.min(1.2, Math.max(0.7, settings.ttsRate || 1.0));
  // If user requested speed outside ElevenLabs' 0.7..1.2 range, apply remaining delta on playbackRate
  const extraPlaybackRate =
    settings.ttsRate > 1.2
      ? settings.ttsRate / 1.2
      : settings.ttsRate < 0.7
        ? settings.ttsRate / 0.7
        : 1.0;

  try {
    let nextPromise: Promise<ArrayBuffer> | null = synthesizeWithElevenLabs(
      chunks[0],
      settings.elevenLabsVoiceId,
      settings.elevenLabsModel,
      apiSpeed
    );

    for (let i = 0; i < chunks.length; i++) {
      if (runId !== activeRunId || !nextPromise) return;
      const mp3 = await nextPromise;
      if (runId !== activeRunId) return;
      callbacks?.onLoadingChange?.(false);

      if (i + 1 < chunks.length) {
        nextPromise = synthesizeWithElevenLabs(
          chunks[i + 1],
          settings.elevenLabsVoiceId,
          settings.elevenLabsModel,
          apiSpeed
        );
      } else {
        nextPromise = null;
      }

      await playAudioBuffer(mp3, 'audio/mpeg', runId, extraPlaybackRate);
    }

    if (runId === activeRunId) {
      callbacks?.onEnd?.();
    }
  } catch (err) {
    if (runId !== activeRunId) return;
    callbacks?.onLoadingChange?.(false);
    const msg =
      err instanceof Error ? err.message : 'ElevenLabs čítanie zlyhalo.';
    callbacks?.onError?.(msg);
    callbacks?.onEnd?.();
  }
}

function speakWithSystem(
  trimmed: string,
  settings: VoiceSettings,
  runId: number,
  callbacks?: {
    onStart?: () => void;
    onEnd?: () => void;
    onError?: (message: string) => void;
  },
  alreadyStarted = false
): void {
  if (!isSystemTtsSupported()) {
    callbacks?.onError?.('Čítanie nahlas nie je v tomto zariadení podporované.');
    callbacks?.onEnd?.();
    return;
  }

  const chunks = splitIntoChunks(trimmed);
  const voice = pickBestVoice(settings.ttsVoiceUri);

  let idx = 0;
  if (!alreadyStarted) {
    callbacks?.onStart?.();
  }

  const speakNext = () => {
    if (runId !== activeRunId) return;
    if (idx >= chunks.length) {
      callbacks?.onEnd?.();
      return;
    }

    const utter = new SpeechSynthesisUtterance(chunks[idx++]);
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    } else {
      utter.lang = 'sk-SK';
    }
    utter.rate = settings.ttsRate;
    utter.onend = () => {
      if (runId === activeRunId) speakNext();
    };
    utter.onerror = (ev) => {
      if (runId !== activeRunId) return;
      if (ev.error === 'interrupted' || ev.error === 'canceled') {
        callbacks?.onEnd?.();
        return;
      }
      callbacks?.onError?.('Nepodarilo sa prečítať text nahlas.');
      callbacks?.onEnd?.();
    };

    window.speechSynthesis.speak(utter);
  };

  speakNext();
}

async function speakWithPiper(
  trimmed: string,
  settings: VoiceSettings,
  runId: number,
  callbacks?: {
    onStart?: () => void;
    onEnd?: () => void;
    onError?: (message: string) => void;
  }
): Promise<void> {
  const chunks = splitIntoChunks(trimmed, 220);
  if (chunks.length === 0) {
    callbacks?.onEnd?.();
    return;
  }

  callbacks?.onStart?.();

  try {
    // Pipeline lookahead: start synthesizing the next sentence while the current one plays
    let nextPromise: Promise<ArrayBuffer> | null = synthesizeWithPiper(
      chunks[0],
      settings.piperVoice,
      settings.ttsRate
    );

    for (let i = 0; i < chunks.length; i++) {
      if (runId !== activeRunId || !nextPromise) return;
      const wav = await nextPromise;
      if (runId !== activeRunId) return;

      if (i + 1 < chunks.length) {
        nextPromise = synthesizeWithPiper(chunks[i + 1], settings.piperVoice, settings.ttsRate);
      } else {
        nextPromise = null;
      }

      await playWavBuffer(wav, runId);
    }

    if (runId === activeRunId) {
      callbacks?.onEnd?.();
    }
  } catch (err) {
    if (runId !== activeRunId) return;
    const msg =
      err instanceof Error ? err.message : 'Nepodarilo sa spustiť lokálny Piper hlas.';
    // Graceful fallback to system TTS only if user is offline before downloading Piper
    if (!navigator.onLine && isSystemTtsSupported()) {
      speakWithSystem(trimmed, settings, runId, callbacks, true);
      return;
    }
    callbacks?.onError?.(msg);
    callbacks?.onEnd?.();
  }
}

export function speakText(
  text: string,
  settings: VoiceSettings,
  callbacks?: {
    isSecret?: boolean;
    onStart?: () => void;
    onLoadingChange?: (loading: boolean) => void;
    onEnd?: () => void;
    onError?: (message: string) => void;
  }
): void {
  if (!isTtsSupported()) {
    callbacks?.onError?.('Čítanie nahlas nie je v tomto zariadení podporované.');
    return;
  }

  const trimmed = text.trim();
  if (!trimmed) {
    callbacks?.onError?.('Poznámka neobsahuje žiadny text na prečítanie.');
    return;
  }

  stopSpeaking();
  const runId = activeRunId;

  // Never send Secret note content to external cloud TTS — force local offline Piper
  const effectiveEngine =
    settings.ttsEngine === 'elevenlabs' && callbacks?.isSecret ? 'piper' : settings.ttsEngine;

  if (effectiveEngine === 'elevenlabs') {
    void speakWithElevenLabs(trimmed, settings, runId, callbacks);
  } else if (effectiveEngine === 'piper') {
    void speakWithPiper(trimmed, settings, runId, callbacks);
  } else {
    speakWithSystem(trimmed, settings, runId, callbacks);
  }
}
