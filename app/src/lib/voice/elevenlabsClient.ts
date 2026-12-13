import { invoke } from '@tauri-apps/api/core';
import { runningInTauri } from '$lib/tauri/panel';
import type { ElevenLabsModelId } from '$lib/voice/settings';

export interface ElevenLabsKeyStatus {
  configured: boolean;
  keystore: string;
}

export interface ElevenLabsVoice {
  voiceId: string;
  name: string;
  category: string;
  accent: string;
}

export const DEFAULT_ELEVENLABS_VOICES: ElevenLabsVoice[] = [
  { voiceId: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah (ženský, prirodzený)', category: 'premade', accent: 'multilingual' },
  { voiceId: 'Xb7hH8MSUJpSbSDYk0k2', name: 'Alice (ženský, pokojný)', category: 'premade', accent: 'multilingual' },
  { voiceId: 'JBFqnCBsd6RMkjVDRZzb', name: 'George (mužský, teplý)', category: 'premade', accent: 'multilingual' },
  { voiceId: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel (mužský, rozvážny)', category: 'premade', accent: 'multilingual' },
  { voiceId: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel (ženský, jasný)', category: 'premade', accent: 'multilingual' }
];

const DEFAULT_STATUS: ElevenLabsKeyStatus = {
  configured: false,
  keystore: 'Windows Credential Manager'
};

export async function getElevenLabsKeyStatus(): Promise<ElevenLabsKeyStatus> {
  if (!runningInTauri()) return { ...DEFAULT_STATUS };
  return invoke<ElevenLabsKeyStatus>('elevenlabs_get_key_status');
}

export async function saveElevenLabsApiKey(apiKey: string): Promise<ElevenLabsKeyStatus> {
  if (!runningInTauri()) {
    throw new Error('Bezpečné ukladanie API kľúča vyžaduje aplikáciu CamiNotes.');
  }
  return invoke<ElevenLabsKeyStatus>('elevenlabs_save_api_key', { apiKey });
}

export async function deleteElevenLabsApiKey(): Promise<ElevenLabsKeyStatus> {
  if (!runningInTauri()) return { ...DEFAULT_STATUS };
  return invoke<ElevenLabsKeyStatus>('elevenlabs_delete_api_key');
}

export async function listElevenLabsVoices(): Promise<ElevenLabsVoice[]> {
  if (!runningInTauri()) return [...DEFAULT_ELEVENLABS_VOICES];
  return invoke<ElevenLabsVoice[]>('elevenlabs_list_voices');
}

export async function synthesizeWithElevenLabs(
  text: string,
  voiceId: string,
  modelId: ElevenLabsModelId,
  speed: number
): Promise<ArrayBuffer> {
  if (!runningInTauri()) {
    throw new Error('ElevenLabs vyžaduje spustenú aplikáciu CamiNotes.');
  }
  return invoke<ArrayBuffer>('elevenlabs_synthesize', {
    request: {
      text,
      voiceId,
      modelId,
      speed
    }
  });
}
