export type AiProvider = 'gemini' | 'claude' | 'openai';

export type AiNoteAction = 'summarize' | 'rewrite' | 'expand' | 'custom';

export interface AiKeyStatus {
  gemini: boolean;
  claude: boolean;
  openai: boolean;
  keystore: string;
}

export interface AiSettings {
  enabled: boolean;
  provider: AiProvider;
  models: Record<AiProvider, string>;
}

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiProviderInfo {
  id: AiProvider;
  label: string;
  defaultModel: string;
  presets: string[];
  keyPlaceholder: string;
}

export const AI_PROVIDERS: Record<AiProvider, AiProviderInfo> = {
  gemini: {
    id: 'gemini',
    label: 'Gemini',
    defaultModel: 'gemini-2.5-flash',
    presets: ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.5-pro'],
    keyPlaceholder: 'AIzaSy…'
  },
  claude: {
    id: 'claude',
    label: 'Claude',
    defaultModel: 'claude-sonnet-4-20250514',
    presets: ['claude-haiku-4-5-20251001', 'claude-sonnet-4-20250514'],
    keyPlaceholder: 'sk-ant-api03-…'
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
    presets: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4.1'],
    keyPlaceholder: 'sk-proj-…'
  }
};

export const AI_PROVIDER_LIST: AiProviderInfo[] = [
  AI_PROVIDERS.gemini,
  AI_PROVIDERS.claude,
  AI_PROVIDERS.openai
];
