import type { WhisperLanguage, WhisperModelId } from '$lib/voice/settings';

export interface WhisperProgress {
  phase: 'idle' | 'downloading' | 'ready' | 'transcribing';
  model: WhisperModelId | null;
  progress: number;
  file?: string;
}

type WorkerOutbound =
  | { type: 'status'; status: string; model: WhisperModelId; progress: number; file?: string }
  | { type: 'progress'; model: WhisperModelId; progress: number; file?: string }
  | { type: 'ready'; model: WhisperModelId }
  | { type: 'transcribing'; id: number }
  | { type: 'result'; id: number; text: string }
  | { type: 'error'; id?: number; error: string };

let worker: Worker | null = null;
let loadedModel: WhisperModelId | null = null;
let reqCounter = 1;

const pending = new Map<
  number,
  { resolve: (text: string) => void; reject: (err: Error) => void }
>();
const loadWaiters: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];
const listeners = new Set<(state: WhisperProgress) => void>();

let currentState: WhisperProgress = {
  phase: 'idle',
  model: null,
  progress: 0
};

function notify(next: WhisperProgress) {
  currentState = next;
  for (const fn of listeners) {
    fn(next);
  }
}

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./whisperWorker.ts', import.meta.url), {
      type: 'module'
    });
    worker.addEventListener('message', (event: MessageEvent<WorkerOutbound>) => {
      const msg = event.data;
      if (msg.type === 'status' || msg.type === 'progress') {
        notify({
          phase: 'downloading',
          model: msg.model,
          progress: msg.progress,
          file: msg.file
        });
      } else if (msg.type === 'ready') {
        loadedModel = msg.model;
        notify({ phase: 'ready', model: msg.model, progress: 100 });
        while (loadWaiters.length > 0) {
          loadWaiters.shift()?.resolve();
        }
      } else if (msg.type === 'transcribing') {
        notify({ phase: 'transcribing', model: loadedModel, progress: 100 });
      } else if (msg.type === 'result') {
        notify({ phase: 'ready', model: loadedModel, progress: 100 });
        const entry = pending.get(msg.id);
        if (entry) {
          pending.delete(msg.id);
          entry.resolve(msg.text);
        }
      } else if (msg.type === 'error') {
        notify({ phase: loadedModel ? 'ready' : 'idle', model: loadedModel, progress: 0 });
        const err = new Error(msg.error || 'Chyba lokálneho Whisper modelu.');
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
      const err = new Error(ev.message || 'Chyba Whisper worker vlákna.');
      for (const entry of pending.values()) {
        entry.reject(err);
      }
      pending.clear();
      while (loadWaiters.length > 0) {
        loadWaiters.shift()?.reject(err);
      }
      notify({ phase: 'idle', model: null, progress: 0 });
    });
  }
  return worker;
}

export function subscribeWhisperState(fn: (state: WhisperProgress) => void): () => void {
  listeners.add(fn);
  fn(currentState);
  return () => {
    listeners.delete(fn);
  };
}

export function preloadWhisperModel(model: WhisperModelId): Promise<void> {
  if (loadedModel === model) return Promise.resolve();
  return new Promise((resolve, reject) => {
    loadWaiters.push({ resolve, reject });
    getWorker().postMessage({ type: 'load', model });
  });
}

export function transcribeWithLocalWhisper(
  audio16k: Float32Array,
  model: WhisperModelId,
  language: WhisperLanguage
): Promise<string> {
  return new Promise((resolve, reject) => {
    const id = reqCounter++;
    pending.set(id, { resolve, reject });
    const w = getWorker();
    w.postMessage(
      {
        type: 'transcribe',
        id,
        model,
        language,
        audio: audio16k
      },
      [audio16k.buffer]
    );
  });
}
