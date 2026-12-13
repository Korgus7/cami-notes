const TARGET_SAMPLE_RATE = 16_000;
const SPEECH_RMS_THRESHOLD = 0.014;
const MIN_SPEECH_MS = 260;
const PAUSE_FLUSH_MS = 1_300;
const MAX_SEGMENT_MS = 14_000;
const PRE_ROLL_CHUNKS = 4;
const AUTO_STOP_AFTER_SPEECH_MS = 6_000;
const AUTO_STOP_NO_SPEECH_MS = 12_000;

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

function mergeChunks(chunks: Float32Array[], totalSamples: number): Float32Array {
  const merged = new Float32Array(totalSamples);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

export interface MicRecordingSession {
  stop: () => Promise<Float32Array>;
  cancel: () => void;
}

export interface MicRecordingCallbacks {
  onLevel?: (level: number) => void;
  onSeconds?: (seconds: number) => void;
  onSegment?: (audio16k: Float32Array) => void;
  onAutoStop?: (reason: 'idle' | 'no-speech') => void;
}

export async function startMicRecording(
  callbacks?: MicRecordingCallbacks
): Promise<MicRecordingSession> {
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

  const preRoll: Float32Array[] = [];
  let segmentChunks: Float32Array[] = [];
  let segmentSamples = 0;
  let segmentSpeechMs = 0;
  let segmentDurationMs = 0;
  let silenceMs = 0;
  let inSpeech = false;
  let everSpoke = false;
  let closed = false;
  const startedAt = Date.now();

  const timer = setInterval(() => {
    if (!closed) {
      callbacks?.onSeconds?.(Math.floor((Date.now() - startedAt) / 1000));
    }
  }, 250);

  function flushSegment(): Float32Array | null {
    if (segmentSamples === 0 || segmentSpeechMs < MIN_SPEECH_MS) {
      segmentChunks = [];
      segmentSamples = 0;
      segmentSpeechMs = 0;
      segmentDurationMs = 0;
      inSpeech = false;
      return null;
    }
    const merged = mergeChunks(segmentChunks, segmentSamples);
    segmentChunks = [];
    segmentSamples = 0;
    segmentSpeechMs = 0;
    segmentDurationMs = 0;
    inSpeech = false;
    return resampleTo16k(merged, sourceRate);
  }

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

  processor.onaudioprocess = (event) => {
    if (closed) return;
    const input = event.inputBuffer.getChannelData(0);
    const copy = new Float32Array(input.length);
    copy.set(input);
    const chunkMs = (copy.length / sourceRate) * 1000;

    let sum = 0;
    for (let i = 0; i < copy.length; i++) {
      sum += copy[i] * copy[i];
    }
    const rms = Math.sqrt(sum / copy.length);
    callbacks?.onLevel?.(Math.min(1, rms * 5));

    const isSpeech = rms >= SPEECH_RMS_THRESHOLD;

    if (isSpeech) {
      if (!inSpeech) {
        inSpeech = true;
        for (const pre of preRoll) {
          segmentChunks.push(pre);
          segmentSamples += pre.length;
        }
        preRoll.length = 0;
      }
      segmentChunks.push(copy);
      segmentSamples += copy.length;
      segmentSpeechMs += chunkMs;
      segmentDurationMs += chunkMs;
      silenceMs = 0;
      if (segmentSpeechMs >= MIN_SPEECH_MS) {
        everSpoke = true;
      }

      if (callbacks?.onSegment && segmentDurationMs >= MAX_SEGMENT_MS) {
        const audio16k = flushSegment();
        if (audio16k && audio16k.length >= 3200) {
          callbacks.onSegment(audio16k);
        }
      }
      return;
    }

    // Silence frame
    silenceMs += chunkMs;
    if (inSpeech) {
      segmentChunks.push(copy);
      segmentSamples += copy.length;
      segmentDurationMs += chunkMs;

      if (callbacks?.onSegment && silenceMs >= PAUSE_FLUSH_MS) {
        const audio16k = flushSegment();
        if (audio16k && audio16k.length >= 3200) {
          callbacks.onSegment(audio16k);
        }
      }
    } else {
      preRoll.push(copy);
      if (preRoll.length > PRE_ROLL_CHUNKS) {
        preRoll.shift();
      }
    }

    if (callbacks?.onAutoStop) {
      if (everSpoke && !inSpeech && silenceMs >= AUTO_STOP_AFTER_SPEECH_MS) {
        cleanup();
        callbacks.onAutoStop('idle');
      } else if (!everSpoke && !inSpeech && silenceMs >= AUTO_STOP_NO_SPEECH_MS) {
        cleanup();
        callbacks.onAutoStop('no-speech');
      }
    }
  };

  source.connect(processor);
  processor.connect(audioCtx.destination);

  return {
    async stop(): Promise<Float32Array> {
      cleanup();
      const audio16k = flushSegment();
      return audio16k ?? new Float32Array(0);
    },
    cancel() {
      cleanup();
      preRoll.length = 0;
      segmentChunks = [];
      segmentSamples = 0;
      segmentSpeechMs = 0;
      segmentDurationMs = 0;
      inSpeech = false;
    }
  };
}
