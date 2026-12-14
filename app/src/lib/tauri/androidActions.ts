import { invoke } from '@tauri-apps/api/core';
import { runningInTauri } from './panel';

export interface SharedImagePayload {
  name: string;
  mimeType: string;
  size: number;
  dataUrl: string;
}

export interface PendingAndroidAction {
  id: string;
  kind: 'new_note' | 'new_voice_note' | 'share' | string;
  title?: string;
  text?: string;
  images?: SharedImagePayload[];
  createdAt?: number;
}

export async function takePendingAndroidActions(): Promise<PendingAndroidAction[]> {
  if (!runningInTauri()) return [];
  try {
    const res = await invoke<PendingAndroidAction[]>('take_pending_android_actions');
    return Array.isArray(res) ? res : [];
  } catch {
    return [];
  }
}
