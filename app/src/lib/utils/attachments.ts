import type { NoteAttachment } from '$lib/types';
import { generateUuid } from '$lib/storage/notesDb';

const MAX_SINGLE_FILE_BYTES = 3 * 1024 * 1024; // 3 MB per file (safe for PHP sync + E2EE)
const MAX_NOTE_TOTAL_BYTES = 6 * 1024 * 1024; // 6 MB total attachments per note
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

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Nepodarilo sa načítať súbor.'));
    reader.readAsDataURL(file);
  });
}

function estimateDataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  const b64Len = comma >= 0 ? dataUrl.length - comma - 1 : dataUrl.length;
  return Math.floor((b64Len * 3) / 4);
}

/**
 * Resizes and compresses large photos via Canvas so phone camera shots (5-12 MB)
 * become crisp ~150-300 KB JPEGs that encrypt & sync quickly.
 */
async function compressImageIfNeeded(
  file: File
): Promise<{ dataUrl: string; mimeType: string; size: number; name: string }> {
  const isCompressible =
    file.type.startsWith('image/') &&
    file.type !== 'image/gif' &&
    file.type !== 'image/svg+xml';

  if (!isCompressible || file.size <= 220 * 1024) {
    const dataUrl = await readFileAsDataUrl(file);
    return {
      dataUrl,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
      name: file.name || 'obrazok.png'
    };
  }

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
      const compressedUrl = canvas.toDataURL('image/jpeg', IMAGE_JPEG_QUALITY);
      const compressedSize = estimateDataUrlBytes(compressedUrl);

      if (compressedSize < file.size) {
        const cleanName = (file.name || 'fotka.jpg').replace(/\.[^.]+$/, '') + '.jpg';
        return {
          dataUrl: compressedUrl,
          mimeType: 'image/jpeg',
          size: compressedSize,
          name: cleanName
        };
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    // Fallback to original file if canvas decode fails (e.g. unsupported format)
  }

  const fallbackUrl = await readFileAsDataUrl(file);
  return {
    dataUrl: fallbackUrl,
    mimeType: file.type || 'application/octet-stream',
    size: file.size,
    name: file.name || 'subor'
  };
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
            dataUrl: await readFileAsDataUrl(file),
            mimeType: file.type || 'application/octet-stream',
            size: file.size,
            name: file.name || 'subor'
          };

      if (processed.size > MAX_SINGLE_FILE_BYTES) {
        errors.push(
          `„${processed.name}“ je príliš veľký (${formatFileSize(processed.size)}). Limit na súbor je 3 MB.`
        );
        continue;
      }

      if (currentTotal + processed.size > MAX_NOTE_TOTAL_BYTES) {
        errors.push(
          `„${processed.name}“ presahuje celkový limit príloh v jednej poznámke (6 MB).`
        );
        continue;
      }

      currentTotal += processed.size;
      added.push({
        id: generateUuid(),
        name: processed.name,
        mimeType: processed.mimeType,
        size: processed.size,
        dataUrl: processed.dataUrl,
        created_at: Date.now()
      });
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
      `Hlasová poznámka je príliš veľká (${formatFileSize(blob.size)}). Limit je 3 MB.`
    );
  }
  const currentTotal = existingAttachments.reduce((sum, a) => sum + a.size, 0);
  if (currentTotal + blob.size > MAX_NOTE_TOTAL_BYTES) {
    throw new Error('Hlasová poznámka presahuje celkový limit príloh v jednej poznámke (6 MB).');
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
  const dataUrl = await readFileAsDataUrl(blob);

  return {
    id: generateUuid(),
    name: `Hlasová poznámka ${durLabel}.${ext}`,
    mimeType: cleanMime,
    size: blob.size,
    dataUrl,
    created_at: Date.now()
  };
}

export function downloadAttachment(att: NoteAttachment): void {
  const a = document.createElement('a');
  a.href = att.dataUrl;
  a.download = att.name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
