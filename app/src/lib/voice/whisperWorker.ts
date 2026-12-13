import { env, pipeline } from '@huggingface/transformers';
import type { WhisperLanguage, WhisperModelId } from '$lib/voice/settings';

env.allowLocalModels = false;
env.useBrowserCache = true;
if ('useWasmCache' in env) {
  (env as unknown as { useWasmCache: boolean }).useWasmCache = true;
}

type AsrPipeline = (
  audio: Float32Array,
  options?: Record<string, unknown>
) => Promise<{ text: string } | Array<{ text: string }>>;

let loadedModelId: WhisperModelId | null = null;
let transcriber: AsrPipeline | null = null;
let loadingModelId: WhisperModelId | null = null;
let loadingPromise: Promise<AsrPipeline> | null = null;
let workQueue: Promise<void> = Promise.resolve();

interface LoadMsg {
  type: 'load';
  model: WhisperModelId;
}

interface TranscribeMsg {
  type: 'transcribe';
  id: number;
  model: WhisperModelId;
  language: WhisperLanguage;
  audio: Float32Array;
}

type WorkerInbound = LoadMsg | TranscribeMsg;

async function ensureModelLoaded(model: WhisperModelId): Promise<AsrPipeline> {
  if (transcriber && loadedModelId === model) {
    return transcriber;
  }
  if (loadingPromise && loadingModelId === model) {
    return loadingPromise;
  }

  loadedModelId = null;
  transcriber = null;
  loadingModelId = model;

  self.postMessage({ type: 'status', status: 'loading', model, progress: 0, file: '' });

  const fileProgress = new Map<string, { loaded: number; total: number }>();

  const promise = (async () => {
    const instance = await pipeline('automatic-speech-recognition', model, {
      device: 'wasm',
      dtype: 'q8',
      progress_callback: (ev: {
        status?: string;
        file?: string;
        progress?: number;
        loaded?: number;
        total?: number;
      }) => {
        if (ev.file && typeof ev.loaded === 'number' && typeof ev.total === 'number' && ev.total > 0) {
          fileProgress.set(ev.file, { loaded: ev.loaded, total: ev.total });
          let loadedSum = 0;
          let totalSum = 0;
          for (const entry of fileProgress.values()) {
            loadedSum += entry.loaded;
            totalSum += entry.total;
          }
          const pct = totalSum > 0 ? Math.min(99, Math.round((loadedSum / totalSum) * 100)) : 0;
          self.postMessage({
            type: 'progress',
            model,
            progress: pct,
            file: ev.file
          });
        } else if (typeof ev.progress === 'number') {
          self.postMessage({
            type: 'progress',
            model,
            progress: Math.min(99, Math.round(ev.progress)),
            file: ev.file ?? ''
          });
        }
      }
    });

    transcriber = instance as unknown as AsrPipeline;
    loadedModelId = model;
    self.postMessage({ type: 'ready', model });
    return transcriber;
  })();

  loadingPromise = promise;
  try {
    return await promise;
  } finally {
    if (loadingPromise === promise) {
      loadingPromise = null;
      loadingModelId = null;
    }
  }
}

self.addEventListener('message', (event: MessageEvent<WorkerInbound>) => {
  const msg = event.data;

  workQueue = workQueue.then(async () => {
    if (msg.type === 'load') {
      try {
        await ensureModelLoaded(msg.model);
      } catch (err) {
        self.postMessage({
          type: 'error',
          error: err instanceof Error ? err.message : String(err)
        });
      }
      return;
    }

    if (msg.type === 'transcribe') {
      try {
        const asr = await ensureModelLoaded(msg.model);
        self.postMessage({ type: 'transcribing', id: msg.id });

        const options: Record<string, unknown> = {
          task: 'transcribe',
          chunk_length_s: 30,
          stride_length_s: 5,
          return_timestamps: false
        };
        if (msg.language !== 'auto') {
          options.language = msg.language;
        }

        const output = await asr(msg.audio, options);
        const text = Array.isArray(output)
          ? output.map((o) => o.text ?? '').join(' ').trim()
          : (output?.text ?? '').trim();

        self.postMessage({ type: 'result', id: msg.id, text });
      } catch (err) {
        self.postMessage({
          type: 'error',
          id: msg.id,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
  });
});
