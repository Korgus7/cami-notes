import type { VoiceSettings } from '$lib/voice/settings';

export interface TtsVoiceOption {
  uri: string;
  name: string;
  lang: string;
}

export function isTtsSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function listTtsVoices(): TtsVoiceOption[] {
  if (!isTtsSupported()) return [];
  const voices = window.speechSynthesis.getVoices();
  const sorted = [...voices].sort((a, b) => {
    const score = (v: SpeechSynthesisVoice) => {
      const lang = v.lang.toLowerCase();
      if (lang.startsWith('sk')) return 0;
      if (lang.startsWith('cs')) return 1;
      if (lang.startsWith('en')) return 2;
      return 3;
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
  if (!isTtsSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return null;
  if (preferredUri) {
    const exact = voices.find((v) => v.voiceURI === preferredUri);
    if (exact) return exact;
  }
  return (
    voices.find((v) => v.lang.toLowerCase().startsWith('sk')) ??
    voices.find((v) => v.lang.toLowerCase().startsWith('cs')) ??
    voices.find((v) => v.default) ??
    voices[0] ??
    null
  );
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
 * Splits long text into natural sentence chunks (~220 chars) to avoid Chromium's long-utterance cutoff.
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

export function stopSpeaking(): void {
  activeRunId++;
  if (isTtsSupported()) {
    window.speechSynthesis.cancel();
  }
}

export function speakText(
  text: string,
  settings: VoiceSettings,
  callbacks?: {
    onStart?: () => void;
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
  const chunks = splitIntoChunks(trimmed);
  const voice = pickBestVoice(settings.ttsVoiceUri);

  let idx = 0;
  callbacks?.onStart?.();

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
