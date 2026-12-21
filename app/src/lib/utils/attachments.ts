import type { NoteAttachment } from '$lib/types';
import { resolveAttachmentUrl, storeNewAttachmentFile } from '$lib/utils/attachmentFiles.svelte';

// Files are stored outside the note in 4 MB encrypted chunks, so the server only ever
// receives small pieces; these limits are what one note may carry.
const MAX_SINGLE_FILE_BYTES = 20 * 1024 * 1024; // 20 MB per file
const MAX_NOTE_TOTAL_BYTES = 100 * 1024 * 1024; // 100 MB of attachments per note
const MAX_SINGLE_FILE_LABEL = '20 MB';
const MAX_NOTE_TOTAL_LABEL = '100 MB';
const IMAGE_MAX_DIMENSION = 1400;
const IMAGE_JPEG_QUALITY = 0.82;

export function isImageAttachment(att: Pick<NoteAttachment, 'mimeType' | 'name'>): boolean {
  if (att.mimeType.startsWith('image/')) return true;
  return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(att.name);
}

export function isAudioAttachment(att: Pick<NoteAttachment, 'mimeType' | 'name'>): boolean {
  if (att.mimeType.startsWith('audio/')) return true;
  return /\.(webm|ogg|opus|mp3|m4a|wav|aac)$/i.test(att.name);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

/**
 * Resizes and compresses large photos via Canvas so phone camera shots (5-12 MB)
 * become crisp ~150-300 KB JPEGs that encrypt & sync quickly.
 */
async function compressImageIfNeeded(
  file: File
): Promise<{ blob: Blob; mimeType: string; name: string }> {
  const original = {
    blob: file as Blob,
    mimeType: file.type || 'application/octet-stream',
    name: file.name || 'obrazok.png'
  };
  const isCompressible =
    file.type.startsWith('image/') &&
    file.type !== 'image/gif' &&
    file.type !== 'image/svg+xml';

  if (!isCompressible || file.size <= 220 * 1024) return original;

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Nepodarilo sa načítať obrázok.'));
        el.src = objectUrl;
      });

      const longest = Math.max(img.naturalWidth, img.naturalHeight);
      const scale = longest > IMAGE_MAX_DIMENSION ? IMAGE_MAX_DIMENSION / longest : 1;
      const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
      const targetH = Math.max(1, Math.round(img.naturalHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      ctx.drawImage(img, 0, 0, targetW, targetH);
      const compressed = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', IMAGE_JPEG_QUALITY)
      );

      if (compressed && compressed.size < file.size) {
        return {
          blob: compressed,
          mimeType: 'image/jpeg',
          name: (file.name || 'fotka.jpg').replace(/\.[^.]+$/, '') + '.jpg'
        };
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    // Fallback to original file if canvas decode fails (e.g. unsupported format)
  }

  return { ...original, name: file.name || 'subor' };
}

export async function processFilesToAttachments(
  files: FileList | File[],
  existingAttachments: NoteAttachment[]
): Promise<{ added: NoteAttachment[]; errors: string[] }> {
  const list = Array.from(files);
  const added: NoteAttachment[] = [];
  const errors: string[] = [];

  let currentTotal = existingAttachments.reduce((sum, a) => sum + a.size, 0);

  for (const file of list) {
    try {
      const processed = file.type.startsWith('image/')
        ? await compressImageIfNeeded(file)
        : {
            blob: file as Blob,
            mimeType: file.type || 'application/octet-stream',
            name: file.name || 'subor'
          };

      if (processed.blob.size > MAX_SINGLE_FILE_BYTES) {
        errors.push(
          `„${processed.name}“ je príliš veľký (${formatFileSize(processed.blob.size)}). Limit na súbor je ${MAX_SINGLE_FILE_LABEL}.`
        );
        continue;
      }

      if (currentTotal + processed.blob.size > MAX_NOTE_TOTAL_BYTES) {
        errors.push(
          `„${processed.name}“ presahuje celkový limit príloh v jednej poznámke (${MAX_NOTE_TOTAL_LABEL}).`
        );
        continue;
      }

      currentTotal += processed.blob.size;
      added.push(await storeNewAttachmentFile(processed.blob, processed.name, processed.mimeType));
    } catch (err) {
      errors.push(
        `Nepodarilo sa pridať „${file.name || 'súbor'}“: ${err instanceof Error ? err.message : 'chyba'}`
      );
    }
  }

  return { added, errors };
}

export async function createAudioAttachment(
  blob: Blob,
  mimeType: string,
  durationSec: number,
  existingAttachments: NoteAttachment[]
): Promise<NoteAttachment> {
  if (blob.size === 0) {
    throw new Error('Nahrávka je prázdna.');
  }
  if (blob.size > MAX_SINGLE_FILE_BYTES) {
    throw new Error(
      `Hlasová poznámka je príliš veľká (${formatFileSize(blob.size)}). Limit je ${MAX_SINGLE_FILE_LABEL}.`
    );
  }
  const currentTotal = existingAttachments.reduce((sum, a) => sum + a.size, 0);
  if (currentTotal + blob.size > MAX_NOTE_TOTAL_BYTES) {
    throw new Error(
      `Hlasová poznámka presahuje celkový limit príloh v jednej poznámke (${MAX_NOTE_TOTAL_LABEL}).`
    );
  }

  const cleanMime = (mimeType || blob.type || 'audio/webm').split(';')[0].trim();
  const ext = cleanMime.includes('mp4')
    ? 'm4a'
    : cleanMime.includes('ogg')
      ? 'ogg'
      : cleanMime.includes('wav')
        ? 'wav'
        : 'webm';
  const m = Math.floor(durationSec / 60);
  const s = durationSec % 60;
  const durLabel = `${m}:${s < 10 ? '0' : ''}${s}`;

  return storeNewAttachmentFile(blob, `Hlasová poznámka ${durLabel}.${ext}`, cleanMime);
}

/** Creates an attachment from a data URL (photos shared into the app on Android). */
export async function attachmentFromDataUrl(
  dataUrl: string,
  name: string,
  mimeType: string
): Promise<NoteAttachment> {
  const blob = await (await fetch(dataUrl)).blob();
  return storeNewAttachmentFile(blob, name, mimeType || blob.type || 'application/octet-stream');
}

export async function downloadAttachment(att: NoteAttachment): Promise<void> {
  const href = await resolveAttachmentUrl(att);
  const a = document.createElement('a');
  a.href = href;
  a.download = att.name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
