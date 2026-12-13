import { invoke } from '@tauri-apps/api/core';
import { runningInTauri } from '$lib/tauri/panel';
import type { Note } from '$lib/types';
import type {
  AiChatMessage,
  AiKeyStatus,
  AiNoteAction,
  AiProvider,
  AiSettings
} from '$lib/ai/types';

interface AiCompleteResponse {
  text: string;
  model: string;
}

const DEFAULT_KEY_STATUS: AiKeyStatus = {
  gemini: false,
  claude: false,
  openai: false,
  keystore: 'Windows Credential Manager'
};

export async function getAiKeyStatus(): Promise<AiKeyStatus> {
  if (!runningInTauri()) return { ...DEFAULT_KEY_STATUS };
  return invoke<AiKeyStatus>('ai_get_key_status');
}

export async function saveAiApiKey(
  provider: AiProvider,
  apiKey: string
): Promise<AiKeyStatus> {
  if (!runningInTauri()) {
    throw new Error('Bezpečné ukladanie API kľúča vyžaduje desktopovú aplikáciu.');
  }
  return invoke<AiKeyStatus>('ai_save_api_key', { provider, apiKey });
}

export async function deleteAiApiKey(provider: AiProvider): Promise<AiKeyStatus> {
  if (!runningInTauri()) return { ...DEFAULT_KEY_STATUS };
  return invoke<AiKeyStatus>('ai_delete_api_key', { provider });
}

async function callAi(
  settings: AiSettings,
  systemPrompt: string,
  messages: AiChatMessage[],
  maxTokens = 2048
): Promise<AiCompleteResponse> {
  if (!runningInTauri()) {
    throw new Error('AI volania vyžadujú spustenú Tauri aplikáciu.');
  }
  return invoke<AiCompleteResponse>('ai_complete', {
    request: {
      provider: settings.provider,
      model: settings.models[settings.provider],
      systemPrompt,
      messages,
      maxTokens
    }
  });
}

export async function testAiConnection(settings: AiSettings): Promise<AiCompleteResponse> {
  return callAi(
    settings,
    'Si testovací asistent. Odpovedz čo najkratšie.',
    [{ role: 'user', content: 'Odpovedz jedným slovom: OK' }],
    64
  );
}

export async function runNoteAiAction(
  settings: AiSettings,
  note: Note,
  action: AiNoteAction,
  customInstruction?: string
): Promise<AiCompleteResponse> {
  if (note.secret) {
    throw new Error('Táto poznámka je označená ako Tajná — AI k nej nemá prístup.');
  }
  const noteBlock = [
    `Názov: ${note.title.trim() || 'Bez názvu'}`,
    note.tags.length > 0 ? `Štítky: ${note.tags.map((t) => `#${t}`).join(', ')}` : null,
    '',
    note.content.trim() || '(prázdna poznámka)'
  ]
    .filter((line) => line !== null)
    .join('\n');

  const systemPrompt =
    'Si stručný a presný asistent pre prácu s Markdown poznámkami. ' +
    'Odpovedaj v rovnakom jazyku ako poznámka (ak je prázdna, píš po slovensky). ' +
    'Vráť čistý Markdown bez zbytočných úvodných fráz.';

  let instruction: string;
  switch (action) {
    case 'summarize':
      instruction =
        'Zhrň túto poznámku do prehľadných odrážok (kľúčové body a prípadné úlohy).';
      break;
    case 'rewrite':
      instruction =
        'Prepíš túto poznámku jasnejšie, prehľadnejšie a gramaticky čisto, zachovaj pôvodný význam a Markdown formátovanie.';
      break;
    case 'expand':
      instruction =
        'Doplň a rozviň túto poznámku o chýbajúce praktické detaily, štruktúru alebo nadväzujúce kroky v rovnakom štýle.';
      break;
    case 'custom':
      instruction = customInstruction?.trim() || 'Uprav túto poznámku.';
      break;
  }

  return callAi(
    settings,
    systemPrompt,
    [
      {
        role: 'user',
        content: `${instruction}\n\n---\n${noteBlock}`
      }
    ],
    2048
  );
}

const MAX_CHAT_CONTEXT_CHARS = 28_000;

export async function runNotesChat(
  settings: AiSettings,
  contextNotes: Note[],
  history: AiChatMessage[],
  userQuestion: string
): Promise<AiCompleteResponse> {
  let contextChars = 0;
  const serializedNotes: string[] = [];
  const safeNotes = contextNotes.filter((n) => !n.secret && !n.deleted);

  for (const note of safeNotes) {
    const entry = [
      `### ${note.title.trim() || 'Bez názvu'}`,
      note.tags.length > 0 ? `Štítky: ${note.tags.map((t) => `#${t}`).join(', ')}` : '',
      note.content.trim() || '(prázdna poznámka)'
    ]
      .filter(Boolean)
      .join('\n');

    if (contextChars + entry.length > MAX_CHAT_CONTEXT_CHARS && serializedNotes.length > 0) {
      serializedNotes.push('*(Ďalšie poznámky boli skrátené kvôli limitu kontextu.)*');
      break;
    }

    serializedNotes.push(entry);
    contextChars += entry.length;
  }

  const contextSection =
    serializedNotes.length > 0
      ? serializedNotes.join('\n\n---\n\n')
      : '(Používateľ nevybral žiadne poznámky ako kontext.)';

  const systemPrompt = [
    'Si osobný asistent pre vyhľadávanie, syntézu a prácu nad poznámkami používateľa.',
    'Odpovedaj po slovensky (alebo v jazyku otázky), stručne a v prehľadnom Markdowne.',
    'Opieraj sa predovšetkým o poskytnuté poznámky; ak odpoveď v poznámkach nie je, jasne to povedz.',
    '',
    '=== POZNÁMKY POUŽÍVATEĽA ===',
    contextSection
  ].join('\n');

  const messages: AiChatMessage[] = [
    ...history.slice(-10),
    { role: 'user', content: userQuestion.trim() }
  ];

  return callAi(settings, systemPrompt, messages, 2048);
}
