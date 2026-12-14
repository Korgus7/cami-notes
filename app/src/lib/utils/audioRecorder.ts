export interface AudioRecordingResult {
  blob: Blob;
  mimeType: string;
  durationSec: number;
}

export interface AudioRecordingSession {
  stop: () => Promise<AudioRecordingResult>;
  cancel: () => void;
}

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg'
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

export async function startVoiceNoteRecording(callbacks?: {
  onLevel?: (level: number) => void;
  onSeconds?: (seconds: number) => void;
}): Promise<AudioRecordingSession> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Mikrofón nie je v tomto prostredí dostupný.');
  }
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Nahrávanie zvuku (MediaRecorder) nie je v tomto zariadení podporované.');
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

  const preferredMime = pickSupportedMimeType();
  const options: MediaRecorderOptions = { audioBitsPerSecond: 32_000 };
  if (preferredMime) options.mimeType = preferredMime;

  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, options);
  } catch {
    recorder = new MediaRecorder(stream);
  }

  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  // Optional live level meter via Web Audio AnalyserNode
  let audioCtx: AudioContext | null = null;
  let meterTimer: ReturnType<typeof setInterval> | null = null;
  const startedAt = Date.now();
  let closed = false;

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audioCtx = new AudioCtx();
    const src = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const data = new Uint8Array(analyser.fftSize);

    meterTimer = setInterval(() => {
      if (closed) return;
      callbacks?.onSeconds?.(Math.floor((Date.now() - startedAt) / 1000));
      if (callbacks?.onLevel) {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const norm = (data[i] - 128) / 128;
          sum += norm * norm;
        }
        const rms = Math.sqrt(sum / data.length);
        callbacks.onLevel(Math.min(1, rms * 4.5));
      }
    }, 100);
  } catch {
    meterTimer = setInterval(() => {
      if (!closed) {
        callbacks?.onSeconds?.(Math.floor((Date.now() - startedAt) / 1000));
      }
    }, 250);
  }

  function cleanupStreams() {
    if (closed) return;
    closed = true;
    if (meterTimer) {
      clearInterval(meterTimer);
      meterTimer = null;
    }
    for (const track of stream.getTracks()) {
      track.stop();
    }
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  }

  recorder.start(250);

  return {
    stop(): Promise<AudioRecordingResult> {
      return new Promise((resolve, reject) => {
        const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        if (recorder.state === 'inactive') {
          cleanupStreams();
          const mimeType = recorder.mimeType || preferredMime || 'audio/webm';
          resolve({ blob: new Blob(chunks, { type: mimeType }), mimeType, durationSec });
          return;
        }
        recorder.onstop = () => {
          cleanupStreams();
          const mimeType = (recorder.mimeType || preferredMime || 'audio/webm').split(';')[0];
          const blob = new Blob(chunks, { type: mimeType });
          resolve({ blob, mimeType, durationSec });
        };
        recorder.onerror = () => {
          cleanupStreams();
          reject(new Error('Chyba pri ukladaní hlasovej poznámky.'));
        };
        try {
          recorder.stop();
        } catch (err) {
          cleanupStreams();
          reject(err instanceof Error ? err : new Error('Nepodarilo sa zastaviť nahrávanie.'));
        }
      });
    },
    cancel() {
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
      chunks.length = 0;
      cleanupStreams();
    }
  };
}
