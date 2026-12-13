import { AI_PROVIDERS, type AiProvider, type AiSettings } from '$lib/ai/types';

const AI_SETTINGS_KEY = 'cami_notes_ai_settings_v1';

export function getDefaultAiSettings(): AiSettings {
  return {
    enabled: false,
    provider: 'gemini',
    models: {
      gemini: AI_PROVIDERS.gemini.defaultModel,
      claude: AI_PROVIDERS.claude.defaultModel,
      openai: AI_PROVIDERS.openai.defaultModel
    }
  };
}

export function loadAiSettings(): AiSettings {
  const def = getDefaultAiSettings();
  try {
    const raw = localStorage.getItem(AI_SETTINGS_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<AiSettings>;
    const provider: AiProvider =
      parsed.provider === 'gemini' ||
      parsed.provider === 'claude' ||
      parsed.provider === 'openai'
        ? parsed.provider
        : def.provider;

    return {
      enabled: Boolean(parsed.enabled),
      provider,
      models: {
        gemini:
          typeof parsed.models?.gemini === 'string' && parsed.models.gemini.trim()
            ? parsed.models.gemini.trim()
            : def.models.gemini,
        claude:
          typeof parsed.models?.claude === 'string' && parsed.models.claude.trim()
            ? parsed.models.claude.trim()
            : def.models.claude,
        openai:
          typeof parsed.models?.openai === 'string' && parsed.models.openai.trim()
            ? parsed.models.openai.trim()
            : def.models.openai
      }
    };
  } catch {
    return def;
  }
}

/**
 * Persists only non-secret AI preferences (enabled flag, selected provider, model names).
 * API keys are NEVER stored in localStorage; they live in the OS keystore (Windows Credential Manager).
 */
export function saveAiSettings(settings: AiSettings): void {
  try {
    localStorage.setItem(AI_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}
