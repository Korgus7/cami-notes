import * as ort from 'onnxruntime-web/wasm';
import { createPiperPhonemize } from './piperPhonemize';
import { PIPER_VOICES, type PiperVoiceId } from './settings';

const CACHE_NAME = 'cami-piper-tts-v1';
const HF_BASE = 'https://huggingface.co/diffusionstudio/piper-voices/resolve/main';
const PIPER_WASM_BASE =
  'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize';

interface PiperModelConfig {
  audio: { sample_rate: number };
  espeak: { voice: string };
  inference: {
    noise_scale: number;
    length_scale: number;
    noise_w: number;
  };
  speaker_id_map?: Record<string, number>;
}

type WorkerInbound =
  | { type: 'check'; voiceId: PiperVoiceId }
  | { type: 'load'; voiceId: PiperVoiceId }
  | { type: 'synthesize'; id: number; voiceId: PiperVoiceId; text: string; rate: number };

let ortInitialized = false;
let piperWasmBlobUrl: string | null = null;
let piperDataBlobUrl: string | null = null;
let loadedVoiceId: PiperVoiceId | null = null;
let loadedConfig: PiperModelConfig | null = null;
let loadedSession: ort.InferenceSession | null = null;
let workQueue: Promise<void> = Promise.resolve();

function getVoiceUrls(voiceId: PiperVoiceId): { onnx: string; json: string } {
  const meta = PIPER_VOICES.find((v) => v.id === voiceId) ?? PIPER_VOICES[0];
  return {
    onnx: `${HF_BASE}/${meta.hfPath}`,
    json: `${HF_BASE}/${meta.hfPath}.json`
  };
}

async function openPiperCache(): Promise<Cache | null> {
  if (typeof caches === 'undefined') return null;
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

async function fetchWithProgress(
  url: string,
  onProgress?: (loaded: number, total: number) => void
): Promise<ArrayBuffer> {
  const cache = await openPiperCache();
  if (cache) {
    const cached = await cache.match(url);
    if (cached) {
      const buf = await cached.arrayBuffer();
      onProgress?.(buf.byteLength, buf.byteLength);
      return buf;
    }
  }

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Nepodarilo sa stiahnuť hlasové dáta (HTTP ${res.status}).`);
  }

  const total = Number(res.headers.get('Content-Length') ?? 0);
  const reader = res.body?.getReader();
  let buf: ArrayBuffer;

  if (reader) {
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      onProgress?.(loaded, total);
    }
    const merged = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    buf = merged.buffer;
  } else {
    buf = await res.arrayBuffer();
    onProgress?.(buf.byteLength, total || buf.byteLength);
  }

  if (cache) {
    try {
      const contentType = res.headers.get('Content-Type') || 'application/octet-stream';
      await cache.put(
        url,
        new Response(buf.slice(0), { headers: { 'Content-Type': contentType } })
      );
    } catch {
      // Ignore storage quota errors; runtime still works from memory
    }
  }

  return buf;
}

async function isVoiceCached(voiceId: PiperVoiceId): Promise<boolean> {
  const cache = await openPiperCache();
  if (!cache) return false;
  const { onnx, json } = getVoiceUrls(voiceId);
  const required = [
    onnx,
    json,
    `${PIPER_WASM_BASE}.wasm`,
    `${PIPER_WASM_BASE}.data`
  ];
  const matches = await Promise.all(required.map((u) => cache.match(u)));
  return matches.every(Boolean);
}

async function ensureVoiceLoaded(voiceId: PiperVoiceId): Promise<{
  session: ort.InferenceSession;
  config: PiperModelConfig;
}> {
  if (loadedSession && loadedConfig && loadedVoiceId === voiceId) {
    return { session: loadedSession, config: loadedConfig };
  }

  if (loadedSession) {
    try {
      await loadedSession.release();
    } catch {
      // ignore
    }
    loadedSession = null;
    loadedConfig = null;
    loadedVoiceId = null;
  }

  const alreadyCached = await isVoiceCached(voiceId);
  if (!alreadyCached) {
    self.postMessage({ type: 'progress', voiceId, progress: 1 });
  }

  // Track combined download progress across runtime WASMs + ONNX voice model
  const { onnx, json } = getVoiceUrls(voiceId);
  const progressMap = new Map<string, { loaded: number; total: number }>();
  const report = (key: string, loaded: number, total: number) => {
    if (alreadyCached) return;
    progressMap.set(key, { loaded, total: total || loaded });
    let sumLoaded = 0;
    let sumTotal = 0;
    for (const item of progressMap.values()) {
      sumLoaded += item.loaded;
      sumTotal += item.total;
    }
    const pct = sumTotal > 0 ? Math.min(99, Math.max(1, Math.round((sumLoaded / sumTotal) * 100))) : 1;
    self.postMessage({ type: 'progress', voiceId, progress: pct });
  };

  // Pre-seed approximate totals so the progress bar moves smoothly from 0% to 100%
  if (!alreadyCached) {
    progressMap.set('piperWasm', { loaded: 0, total: 1_200_000 });
    progressMap.set('piperData', { loaded: 0, total: 2_100_000 });
    progressMap.set('onnx', { loaded: 0, total: 63_200_000 });
  }

  const [piperWasmBuf, piperDataBuf, configBuf, modelBuf] = await Promise.all([
    piperWasmBlobUrl
      ? Promise.resolve<ArrayBuffer | null>(null)
      : fetchWithProgress(`${PIPER_WASM_BASE}.wasm`, (l, t) => report('piperWasm', l, t)),
    piperDataBlobUrl
      ? Promise.resolve<ArrayBuffer | null>(null)
      : fetchWithProgress(`${PIPER_WASM_BASE}.data`, (l, t) => report('piperData', l, t)),
    fetchWithProgress(json),
    fetchWithProgress(onnx, (l, t) => report('onnx', l, t))
  ]);

  if (!ortInitialized) {
    ort.env.wasm.numThreads = 1;
    ortInitialized = true;
  }

  if (!piperWasmBlobUrl && piperWasmBuf) {
    piperWasmBlobUrl = URL.createObjectURL(
      new Blob([piperWasmBuf], { type: 'application/wasm' })
    );
  }
  if (!piperDataBlobUrl && piperDataBuf) {
    piperDataBlobUrl = URL.createObjectURL(
      new Blob([piperDataBuf], { type: 'application/octet-stream' })
    );
  }

  const config = JSON.parse(new TextDecoder().decode(configBuf)) as PiperModelConfig;
  const session = await ort.InferenceSession.create(new Uint8Array(modelBuf), {
    executionProviders: ['wasm']
  });

  loadedConfig = config;
  loadedSession = session;
  loadedVoiceId = voiceId;
  self.postMessage({ type: 'ready', voiceId });
  return { session, config };
}

async function phonemize(text: string, espeakVoice: string): Promise<number[]> {
  if (!piperWasmBlobUrl || !piperDataBlobUrl) {
    throw new Error('Piper phonemizer nie je načítaný.');
  }

  const wasmUrl = piperWasmBlobUrl;
  const dataUrl = piperDataBlobUrl;
  const payload = JSON.stringify([{ text: text.trim() }]);

  return new Promise<number[]>((resolve, reject) => {
    let settled = false;
    const finish = (ids: number[]) => {
      if (settled) return;
      settled = true;
      resolve(ids);
    };
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    createPiperPhonemize({
      print: (line: string) => {
        try {
          const parsed = JSON.parse(line) as { phoneme_ids?: number[] };
          if (Array.isArray(parsed.phoneme_ids)) {
            finish(parsed.phoneme_ids);
          }
        } catch {
          // ignore non-JSON informational lines
        }
      },
      printErr: (msg: string) => {
        if (msg && msg.trim()) {
          fail(new Error(msg));
        }
      },
      locateFile: (file: string) => {
        if (file.endsWith('.wasm')) return wasmUrl;
        if (file.endsWith('.data')) return dataUrl;
        return file;
      }
    })
      .then((mod) => {
        mod.callMain([
          '-l',
          espeakVoice,
          '--input',
          payload,
          '--espeak_data',
          '/espeak-ng-data'
        ]);
        if (!settled) {
          finish([]);
        }
      })
      .catch(fail);
  });
}

function pcmToWav(pcm: Float32Array, sampleRate: number): ArrayBuffer {
  const numSamples = pcm.length;
  const headerSize = 44;
  const buf = new ArrayBuffer(headerSize + numSamples * 2);
  const view = new DataView(buf);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let pos = headerSize;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(pos, s < 0 ? s * 32768 : s * 32767, true);
    pos += 2;
  }

  return buf;
}

self.addEventListener('message', (event: MessageEvent<WorkerInbound>) => {
  const msg = event.data;

  if (msg.type === 'check') {
    void isVoiceCached(msg.voiceId)
      .then((cached) => {
        self.postMessage({ type: 'cached', voiceId: msg.voiceId, cached });
      })
      .catch(() => {
        self.postMessage({ type: 'cached', voiceId: msg.voiceId, cached: false });
      });
    return;
  }

  workQueue = workQueue.then(async () => {
    if (msg.type === 'load') {
      try {
        await ensureVoiceLoaded(msg.voiceId);
      } catch (err) {
        self.postMessage({
          type: 'error',
          error: err instanceof Error ? err.message : String(err)
        });
      }
      return;
    }

    if (msg.type === 'synthesize') {
      try {
        const { session, config } = await ensureVoiceLoaded(msg.voiceId);
        self.postMessage({ type: 'synthesizing', id: msg.id, voiceId: msg.voiceId });

        const phonemeIds = await phonemize(msg.text, config.espeak.voice);
        if (phonemeIds.length === 0) {
          const emptyWav = pcmToWav(new Float32Array(0), config.audio.sample_rate);
          self.postMessage({ type: 'audio', id: msg.id, wav: emptyWav }, { transfer: [emptyWav] });
          return;
        }

        const safeRate = Math.min(1.8, Math.max(0.6, msg.rate || 1.0));
        // Slovak Lili has a brisk native cadence; gently relax default speed so 1.0x sounds natural
        const voiceCadence = msg.voiceId === 'sk_SK-lili-medium' ? 1.15 : 1.0;
        const lengthScale = ((config.inference.length_scale ?? 1.0) * voiceCadence) / safeRate;
        const noiseScale = config.inference.noise_scale ?? 0.667;
        const noiseW = config.inference.noise_w ?? 0.8;

        const feeds: Record<string, ort.Tensor> = {
          input: new ort.Tensor(
            'int64',
            BigInt64Array.from(phonemeIds.map((id) => BigInt(id))),
            [1, phonemeIds.length]
          ),
          input_lengths: new ort.Tensor(
            'int64',
            BigInt64Array.from([BigInt(phonemeIds.length)]),
            [1]
          ),
          scales: new ort.Tensor(
            'float32',
            new Float32Array([noiseScale, lengthScale, noiseW]),
            [3]
          )
        };

        if (config.speaker_id_map && Object.keys(config.speaker_id_map).length > 0) {
          feeds.sid = new ort.Tensor('int64', BigInt64Array.from([BigInt(0)]), [1]);
        }

        const results = await session.run(feeds);
        const pcm = results.output.data as Float32Array;
        const wav = pcmToWav(pcm, config.audio.sample_rate);

        self.postMessage({ type: 'audio', id: msg.id, wav }, { transfer: [wav] });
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
