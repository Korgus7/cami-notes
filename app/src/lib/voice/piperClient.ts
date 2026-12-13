import type { PiperVoiceId } from '$lib/voice/settings';

export interface PiperProgress {
  phase: 'idle' | 'downloading' | 'ready' | 'synthesizing';
  voiceId: PiperVoiceId | null;
  progress: number;
  cachedVoices: Partial<Record<PiperVoiceId, boolean>>;
}

type WorkerOutbound =
  | { type: 'cached'; voiceId: PiperVoiceId; cached: boolean }
  | { type: 'progress'; voiceId: PiperVoiceId; progress: number }
  | { type: 'ready'; voiceId: PiperVoiceId }
  | { type: 'synthesizing'; id: number; voiceId: PiperVoiceId }
  | { type: 'audio'; id: number; wav: ArrayBuffer }
  | { type: 'error'; id?: number; error: string };

let worker: Worker | null = null;
let loadedVoice: PiperVoiceId | null = null;
let reqCounter = 1;

const pending = new Map<
  number,
  { resolve: (wav: ArrayBuffer) => void; reject: (err: Error) => void }
>();
const loadWaiters: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];
const listeners = new Set<(state: PiperProgress) => void>();

let currentState: PiperProgress = {
  phase: 'idle',
  voiceId: null,
  progress: 0,
  cachedVoices: {}
};

function notify(next: PiperProgress) {
  currentState = next;
  for (const fn of listeners) {
    fn(next);
  }
}

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./piperWorker.ts', import.meta.url), {
      type: 'module'
    });
    worker.addEventListener('message', (event: MessageEvent<WorkerOutbound>) => {
      const msg = event.data;
      if (msg.type === 'cached') {
        notify({
          ...currentState,
          cachedVoices: {
            ...currentState.cachedVoices,
            [msg.voiceId]: msg.cached
          }
        });
      } else if (msg.type === 'progress') {
        notify({
          ...currentState,
          phase: 'downloading',
          voiceId: msg.voiceId,
          progress: msg.progress
        });
      } else if (msg.type === 'ready') {
        loadedVoice = msg.voiceId;
        notify({
          phase: 'ready',
          voiceId: msg.voiceId,
          progress: 100,
          cachedVoices: {
            ...currentState.cachedVoices,
            [msg.voiceId]: true
          }
        });
        while (loadWaiters.length > 0) {
          loadWaiters.shift()?.resolve();
        }
      } else if (msg.type === 'synthesizing') {
        notify({
          ...currentState,
          phase: 'synthesizing',
          voiceId: msg.voiceId,
          progress: 100
        });
      } else if (msg.type === 'audio') {
        notify({
          ...currentState,
          phase: 'ready',
          voiceId: loadedVoice,
          progress: 100
        });
        const entry = pending.get(msg.id);
        if (entry) {
          pending.delete(msg.id);
          entry.resolve(msg.wav);
        }
      } else if (msg.type === 'error') {
        notify({
          ...currentState,
          phase: loadedVoice ? 'ready' : 'idle',
          voiceId: loadedVoice,
          progress: loadedVoice ? 100 : 0
        });
        const err = new Error(msg.error || 'Chyba lokálneho Piper hlasu.');
        if (typeof msg.id === 'number') {
          const entry = pending.get(msg.id);
          if (entry) {
            pending.delete(msg.id);
            entry.reject(err);
          }
        }
        while (loadWaiters.length > 0) {
          loadWaiters.shift()?.reject(err);
        }
      }
    });

    worker.addEventListener('error', (ev) => {
      const err = new Error(ev.message || 'Chyba Piper worker vlákna.');
      for (const entry of pending.values()) {
        entry.reject(err);
      }
      pending.clear();
      while (loadWaiters.length > 0) {
        loadWaiters.shift()?.reject(err);
      }
      notify({
        ...currentState,
        phase: 'idle',
        voiceId: null,
        progress: 0
      });
    });
  }
  return worker;
}

export function subscribePiperState(fn: (state: PiperProgress) => void): () => void {
  listeners.add(fn);
  fn(currentState);
  return () => {
    listeners.delete(fn);
  };
}

export function checkPiperVoiceCached(voiceId: PiperVoiceId): void {
  if (typeof window === 'undefined') return;
  getWorker().postMessage({ type: 'check', voiceId });
}

export function preloadPiperVoice(voiceId: PiperVoiceId): Promise<void> {
  if (loadedVoice === voiceId) return Promise.resolve();
  return new Promise((resolve, reject) => {
    loadWaiters.push({ resolve, reject });
    getWorker().postMessage({ type: 'load', voiceId });
  });
}

export function synthesizeWithPiper(
  text: string,
  voiceId: PiperVoiceId,
  rate: number
): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const id = reqCounter++;
    pending.set(id, { resolve, reject });
    getWorker().postMessage({
      type: 'synthesize',
      id,
      voiceId,
      text,
      rate
    });
  });
}
