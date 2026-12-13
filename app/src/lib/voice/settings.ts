export type WhisperModelId =
  | 'onnx-community/whisper-tiny'
  | 'onnx-community/whisper-base'
  | 'onnx-community/whisper-small';

export type WhisperLanguage = 'slovak' | 'czech' | 'english' | 'auto';

export type TtsEngine = 'piper' | 'system';

export type PiperVoiceId =
  | 'sk_SK-lili-medium'
  | 'cs_CZ-jirka-medium'
  | 'en_US-amy-medium';

export interface VoiceSettings {
  model: WhisperModelId;
  language: WhisperLanguage;
  ttsEngine: TtsEngine;
  piperVoice: PiperVoiceId;
  ttsRate: number;
  ttsVoiceUri: string;
}

export interface PiperVoiceMeta {
  id: PiperVoiceId;
  label: string;
  sizeHint: string;
  note: string;
  hfPath: string;
}

export const PIPER_VOICES: PiperVoiceMeta[] = [
  {
    id: 'sk_SK-lili-medium',
    label: 'Slovenčina – Lili (neurónový)',
    sizeHint: '~63 MB',
    note: 'Prirodzený ženský slovenský hlas, 100 % offline',
    hfPath: 'sk/sk_SK/lili/medium/sk_SK-lili-medium.onnx'
  },
  {
    id: 'cs_CZ-jirka-medium',
    label: 'Čeština – Jirka (neurónový)',
    sizeHint: '~63 MB',
    note: 'Prirodzený mužský český hlas, 100 % offline',
    hfPath: 'cs/cs_CZ/jirka/medium/cs_CZ-jirka-medium.onnx'
  },
  {
    id: 'en_US-amy-medium',
    label: 'Angličtina – Amy (neurónový)',
    sizeHint: '~63 MB',
    note: 'Prirodzený ženský anglický hlas, 100 % offline',
    hfPath: 'en/en_US/amy/medium/en_US-amy-medium.onnx'
  }
];

export interface WhisperModelMeta {
  id: WhisperModelId;
  label: string;
  sizeHint: string;
  note: string;
}

export const WHISPER_MODELS: WhisperModelMeta[] = [
  {
    id: 'onnx-community/whisper-tiny',
    label: 'Whisper Tiny (najrýchlejší)',
    sizeHint: '~40 MB',
    note: 'Veľmi rýchly, základná presnosť slovenčiny'
  },
  {
    id: 'onnx-community/whisper-base',
    label: 'Whisper Base (odporúčaný)',
    sizeHint: '~75 MB',
    note: 'Dobrý pomer rýchlosti a presnosti pre slovenčinu'
  },
  {
    id: 'onnx-community/whisper-small',
    label: 'Whisper Small (najpresnejší)',
    sizeHint: '~240 MB',
    note: 'Najlepšia slovenčina, náročnejší na RAM a čas'
  }
];

export const WHISPER_LANGUAGES: { id: WhisperLanguage; label: string }[] = [
  { id: 'slovak', label: 'Slovenčina' },
  { id: 'czech', label: 'Čeština' },
  { id: 'english', label: 'Angličtina' },
  { id: 'auto', label: 'Automaticky' }
];

const VOICE_KEY = 'cami_notes_voice_v1';

const DEFAULT_VOICE: VoiceSettings = {
  model: 'onnx-community/whisper-base',
  language: 'slovak',
  ttsEngine: 'piper',
  piperVoice: 'sk_SK-lili-medium',
  ttsRate: 1.0,
  ttsVoiceUri: ''
};

export function loadVoiceSettings(): VoiceSettings {
  try {
    const raw = localStorage.getItem(VOICE_KEY);
    if (!raw) return { ...DEFAULT_VOICE };
    const parsed = JSON.parse(raw) as Partial<VoiceSettings>;
    const validModel = WHISPER_MODELS.some((m) => m.id === parsed.model)
      ? (parsed.model as WhisperModelId)
      : DEFAULT_VOICE.model;
    const validLang = WHISPER_LANGUAGES.some((l) => l.id === parsed.language)
      ? (parsed.language as WhisperLanguage)
      : DEFAULT_VOICE.language;
    const validEngine: TtsEngine =
      parsed.ttsEngine === 'system' || parsed.ttsEngine === 'piper'
        ? parsed.ttsEngine
        : DEFAULT_VOICE.ttsEngine;
    const validPiperVoice = PIPER_VOICES.some((v) => v.id === parsed.piperVoice)
      ? (parsed.piperVoice as PiperVoiceId)
      : DEFAULT_VOICE.piperVoice;
    const rate =
      typeof parsed.ttsRate === 'number' && Number.isFinite(parsed.ttsRate)
        ? Math.min(1.8, Math.max(0.6, Math.round(parsed.ttsRate * 10) / 10))
        : DEFAULT_VOICE.ttsRate;
    return {
      model: validModel,
      language: validLang,
      ttsEngine: validEngine,
      piperVoice: validPiperVoice,
      ttsRate: rate,
      ttsVoiceUri: typeof parsed.ttsVoiceUri === 'string' ? parsed.ttsVoiceUri : ''
    };
  } catch {
    return { ...DEFAULT_VOICE };
  }
}

export function saveVoiceSettings(settings: VoiceSettings): void {
  try {
    localStorage.setItem(VOICE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}
