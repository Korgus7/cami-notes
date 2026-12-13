const TARGET_SAMPLE_RATE = 16_000;

function resampleTo16k(input: Float32Array, inputRate: number): Float32Array {
  if (inputRate === TARGET_SAMPLE_RATE || input.length === 0) {
    return input;
  }
  const ratio = inputRate / TARGET_SAMPLE_RATE;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    output[i] = s0 + (s1 - s0) * frac;
  }
  return output;
}

export interface MicRecordingSession {
  stop: () => Promise<Float32Array>;
  cancel: () => void;
}

export async function startMicRecording(callbacks?: {
  onLevel?: (level: number) => void;
  onSeconds?: (seconds: number) => void;
}): Promise<MicRecordingSession> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Mikrofón nie je v tomto prostredí dostupný.');
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      throw new Error('Prístup k mikrofónu bol zamietnutý. Povoľ mikrofón v systéme.');
    }
    if (name === 'NotFoundError') {
      throw new Error('Nenašiel sa žiadny pripojený mikrofón.');
    }
    throw new Error(
      err instanceof Error ? `Nepodarilo sa spustiť mikrofón: ${err.message}` : 'Chyba mikrofónu.'
    );
  }

  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx();
  const sourceRate = audioCtx.sampleRate;
  const source = audioCtx.createMediaStreamSource(stream);
  const processor = audioCtx.createScriptProcessor(4096, 1, 1);

  const chunks: Float32Array[] = [];
  let totalSamples = 0;
  let closed = false;
  const startedAt = Date.now();

  const timer = setInterval(() => {
    if (!closed) {
      callbacks?.onSeconds?.(Math.floor((Date.now() - startedAt) / 1000));
    }
  }, 250);

  processor.onaudioprocess = (event) => {
    if (closed) return;
    const input = event.inputBuffer.getChannelData(0);
    const copy = new Float32Array(input.length);
    copy.set(input);
    chunks.push(copy);
    totalSamples += copy.length;

    if (callbacks?.onLevel) {
      let sum = 0;
      for (let i = 0; i < input.length; i++) {
        sum += input[i] * input[i];
      }
      const rms = Math.sqrt(sum / input.length);
      callbacks.onLevel(Math.min(1, rms * 5));
    }
  };

  source.connect(processor);
  processor.connect(audioCtx.destination);

  function cleanup() {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    try {
      processor.disconnect();
      source.disconnect();
    } catch {
      // ignore
    }
    for (const track of stream.getTracks()) {
      track.stop();
    }
    void audioCtx.close().catch(() => {});
  }

  return {
    async stop(): Promise<Float32Array> {
      cleanup();
      const merged = new Float32Array(totalSamples);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      return resampleTo16k(merged, sourceRate);
    },
    cancel() {
      cleanup();
      chunks.length = 0;
    }
  };
}
