/**
 * Files of attachments stored outside the note (blobId). Keeps the vault key needed to
 * encrypt/decrypt chunks, downloads missing chunks from the server on demand and caches
 * object URLs for display.
 */
import type { NoteAttachment, VaultMeta } from '$lib/types';
import { generateUuid } from '$lib/storage/notesDb';
import {
  deleteBlobLocal,
  missingChunkIndexes,
  putDownloadedChunk,
  queueRemoteDelete,
  readBlob,
  storeBlob
} from '$lib/storage/blobStore';
import { apiBlobDownload } from '$lib/sync/api';

let vaultKey: CryptoKey | null = null;
let vaultMeta: VaultMeta | null = null;

/** Called by the page whenever the vault key or account changes. */
export function setAttachmentContext(key: CryptoKey | null, meta: VaultMeta): void {
  vaultKey = key;
  vaultMeta = meta;
}

const urls = $state<Record<string, string>>({});
const errors = $state<Record<string, string>>({});
const inFlight = new Map<string, Promise<Blob>>();

/** URL to show the attachment (img/audio), or null while it is still loading. */
export function attachmentSrc(att: NoteAttachment): string | null {
  if (att.dataUrl) return att.dataUrl;
  return urls[att.id] ?? null;
}

export function attachmentLoadError(att: NoteAttachment): string | null {
  return errors[att.id] ?? null;
}

/** Saves a new file into the chunk store and returns its attachment record. */
export async function storeNewAttachmentFile(
  blob: Blob,
  name: string,
  mimeType: string
): Promise<NoteAttachment> {
  const id = generateUuid();
  const chunks = await storeBlob(id, blob, vaultKey);
  urls[id] = URL.createObjectURL(blob);
  return {
    id,
    name,
    mimeType,
    size: blob.size,
    blobId: id,
    chunks,
    created_at: Date.now()
  };
}

async function loadBlob(att: NoteAttachment): Promise<Blob> {
  if (att.dataUrl) {
    const res = await fetch(att.dataUrl);
    return res.blob();
  }
  const blobId = att.blobId as string;
  const total = att.chunks ?? 1;

  const missing = await missingChunkIndexes(blobId, total);
  if (missing.length > 0) {
    const meta = vaultMeta;
    if (!meta || meta.mode !== 'synced' || !meta.token) {
      throw new Error('Súbor prílohy nie je v tomto zariadení.');
    }
    for (const idx of missing) {
      const data = await apiBlobDownload(meta.apiBaseUrl, meta.token, blobId, idx);
      await putDownloadedChunk(blobId, idx, total, data);
    }
  }

  const blob = await readBlob(blobId, total, att.mimeType, vaultKey);
  if (!blob) throw new Error('Súbor prílohy je neúplný.');
  return blob;
}

/** Full file of the attachment (downloads missing chunks when needed). */
export function resolveAttachmentBlob(att: NoteAttachment): Promise<Blob> {
  const running = inFlight.get(att.id);
  if (running) return running;
  const p = loadBlob(att).finally(() => inFlight.delete(att.id));
  inFlight.set(att.id, p);
  return p;
}

/** URL usable for download/playback; waits for the file when it is not loaded yet. */
export async function resolveAttachmentUrl(att: NoteAttachment): Promise<string> {
  const ready = attachmentSrc(att);
  if (ready) return ready;
  const blob = await resolveAttachmentBlob(att);
  if (!urls[att.id]) urls[att.id] = URL.createObjectURL(blob);
  return urls[att.id];
}

/** Starts loading the attachment for display (images in the tray, lightbox, print). */
export function ensureAttachmentUrl(att: NoteAttachment): void {
  if (att.dataUrl || urls[att.id] || inFlight.has(att.id)) return;
  delete errors[att.id];
  resolveAttachmentUrl(att).catch((err) => {
    errors[att.id] = err instanceof Error ? err.message : String(err);
  });
}

/** Data URL of the attachment (Windows drag-out hands the file to Rust this way). */
export async function attachmentDataUrl(att: NoteAttachment): Promise<string> {
  if (att.dataUrl) return att.dataUrl;
  const blob = await resolveAttachmentBlob(att);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Nepodarilo sa načítať súbor.'));
    reader.readAsDataURL(blob);
  });
}

/** Removes files of attachments that were deleted (locally now, on the server at next sync). */
export async function discardAttachmentFiles(atts: NoteAttachment[]): Promise<void> {
  const blobIds = atts.filter((a) => a.blobId).map((a) => a.blobId as string);
  if (blobIds.length === 0) return;
  for (const att of atts) {
    const url = urls[att.id];
    if (url) {
      URL.revokeObjectURL(url);
      delete urls[att.id];
    }
  }
  for (const id of blobIds) {
    try {
      await deleteBlobLocal(id);
    } catch {
      // ignore – file may not be stored on this device
    }
  }
  if (vaultMeta?.mode === 'synced') queueRemoteDelete(blobIds);
}

/** Drops decrypted files from memory (vault locked / logged out). */
export function clearAttachmentUrlCache(): void {
  for (const id of Object.keys(urls)) {
    URL.revokeObjectURL(urls[id]);
    delete urls[id];
  }
  for (const id of Object.keys(errors)) delete errors[id];
}
