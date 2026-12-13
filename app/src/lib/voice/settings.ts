export type WhisperModelId =
  | 'onnx-community/whisper-tiny'
  | 'onnx-community/whisper-base'
  | 'onnx-community/whisper-small';

export type WhisperLanguage = 'slovak' | 'czech' | 'english' | 'auto';

export interface VoiceSettings {
  model: WhisperModelId;
  language: WhisperLanguage;
  ttsRate: number;
  ttsVoiceUri: string;
}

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
    const rate =
      typeof parsed.ttsRate === 'number' && Number.isFinite(parsed.ttsRate)
        ? Math.min(1.8, Math.max(0.6, Math.round(parsed.ttsRate * 10) / 10))
        : DEFAULT_VOICE.ttsRate;
    return {
      model: validModel,
      language: validLang,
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
