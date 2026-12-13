let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  return audioCtx;
}

/**
 * Plays a soft, warm 3-note chime (C5 -> E5 -> G5) using Web Audio API.
 * Completely offline, zero external audio assets.
 */
export function playReminderChime(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [
      { freq: 523.25, start: 0.0, duration: 0.55, peak: 0.14 }, // C5
      { freq: 659.25, start: 0.16, duration: 0.65, peak: 0.14 }, // E5
      { freq: 783.99, start: 0.34, duration: 0.95, peak: 0.16 } // G5
    ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const gain = ctx.createGain();
      const harmonicGain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.start);

      harmonic.type = 'triangle';
      harmonic.frequency.setValueAtTime(n.freq * 2, now + n.start);

      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.linearRampToValueAtTime(n.peak, now + n.start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.duration);

      harmonicGain.gain.setValueAtTime(0.0001, now + n.start);
      harmonicGain.gain.linearRampToValueAtTime(n.peak * 0.18, now + n.start + 0.02);
      harmonicGain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.duration * 0.7);

      osc.connect(gain);
      harmonic.connect(harmonicGain);
      gain.connect(ctx.destination);
      harmonicGain.connect(ctx.destination);

      osc.start(now + n.start);
      harmonic.start(now + n.start);
      osc.stop(now + n.start + n.duration + 0.05);
      harmonic.stop(now + n.start + n.duration + 0.05);
    }
  } catch {
    // Audio playback blocked or unavailable
  }
}

export function toDatetimeLocalValue(timestampMs: number): string {
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromDatetimeLocalValue(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

export function formatReminderTime(timestampMs: number): string {
  const target = new Date(timestampMs);
  const now = new Date();

  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);

  const timeStr = new Intl.DateTimeFormat('sk-SK', {
    hour: '2-digit',
    minute: '2-digit'
  }).format(target);

  if (sameDay(target, now)) return `Dnes ${timeStr}`;
  if (sameDay(target, tomorrow)) return `Zajtra ${timeStr}`;

  const dateStr = new Intl.DateTimeFormat('sk-SK', {
    day: 'numeric',
    month: 'numeric'
  }).format(target);
  return `${dateStr} ${timeStr}`;
}

export function getTomorrowMorningMs(hour = 9): number {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
}
