/**
 * Attachment files stored separately from notes, split into 4 MB chunks.
 *
 * Each chunk lives in IndexedDB (store `blob_chunks`). When the vault has a master key
 * the chunk is AES-GCM encrypted and stored as `iv (12 B) || ciphertext`, exactly the
 * bytes uploaded to the server (`blob.php`). Without a key (plaintext local mode) the
 * chunk is stored as-is and never uploaded.
 */
import { randomBytes } from '$lib/crypto/e2ee';
import { BLOB_CHUNK_STORE, openDb } from '$lib/storage/notesDb';

export const BLOB_CHUNK_SIZE = 4 * 1024 * 1024;
const IV_LENGTH = 12;
const REMOTE_DELETE_QUEUE_KEY = 'cami_notes_blob_deletes_v1';

interface BlobChunkRecord {
  key: string;
  blobId: string;
  idx: number;
  total: number;
  /** true = `data` is iv || AES-GCM ciphertext */
  enc: boolean;
  data: ArrayBuffer;
  /** 1 = still needs upload to the server (field absent once uploaded) */
  pending?: 1;
}

export interface PendingChunkRef {
  key: string;
  blobId: string;
  idx: number;
  total: number;
}

function chunkKey(blobId: string, idx: number): string {
  return `${blobId}:${idx}`;
}

export function chunkCountFor(size: number): number {
  return Math.max(1, Math.ceil(size / BLOB_CHUNK_SIZE));
}

async function requireDb(): Promise<IDBDatabase> {
  const db = await openDb();
  if (!db) throw new Error('Úložisko príloh (IndexedDB) nie je dostupné.');
  return db;
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getRecord(key: string): Promise<BlobChunkRecord | undefined> {
  const db = await requireDb();
  const tx = db.transaction(BLOB_CHUNK_STORE, 'readonly');
  return requestToPromise(
    tx.objectStore(BLOB_CHUNK_STORE).get(key) as IDBRequest<BlobChunkRecord | undefined>
  );
}

async function putRecord(record: BlobChunkRecord): Promise<void> {
  const db = await requireDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(BLOB_CHUNK_STORE, 'readwrite');
    tx.objectStore(BLOB_CHUNK_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Zápis prílohy bol prerušený.'));
  });
}

async function getKeysForBlob(blobId: string): Promise<string[]> {
  const db = await requireDb();
  const tx = db.transaction(BLOB_CHUNK_STORE, 'readonly');
  const keys = await requestToPromise(
    tx.objectStore(BLOB_CHUNK_STORE).index('blobId').getAllKeys(IDBKeyRange.only(blobId))
  );
  return keys.map(String);
}

async function encryptChunk(key: CryptoKey, plain: ArrayBuffer): Promise<ArrayBuffer> {
  const iv = randomBytes(IV_LENGTH);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  const out = new Uint8Array(IV_LENGTH + ct.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ct), IV_LENGTH);
  return out.buffer;
}

async function decryptChunk(key: CryptoKey, data: ArrayBuffer): Promise<ArrayBuffer> {
  const bytes = new Uint8Array(data);
  const iv = bytes.slice(0, IV_LENGTH);
  const ct = bytes.slice(IV_LENGTH);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
}

/**
 * Splits a file into chunks and stores them locally (encrypted when a key is given).
 * Returns the number of chunks.
 */
export async function storeBlob(
  blobId: string,
  blob: Blob,
  key: CryptoKey | null
): Promise<number> {
  const total = chunkCountFor(blob.size);
  for (let idx = 0; idx < total; idx++) {
    const plain = await blob
      .slice(idx * BLOB_CHUNK_SIZE, Math.min(blob.size, (idx + 1) * BLOB_CHUNK_SIZE))
      .arrayBuffer();
    const record: BlobChunkRecord = {
      key: chunkKey(blobId, idx),
      blobId,
      idx,
      total,
      enc: key !== null,
      data: key ? await encryptChunk(key, plain) : plain
    };
    if (key) record.pending = 1;
    await putRecord(record);
  }
  return total;
}

/** True when every chunk of the file is stored locally. */
export async function hasCompleteBlob(blobId: string, total: number): Promise<boolean> {
  const keys = await getKeysForBlob(blobId);
  return keys.length >= total;
}

/** Indexes of chunks that are not stored locally yet. */
export async function missingChunkIndexes(blobId: string, total: number): Promise<number[]> {
  const have = new Set(await getKeysForBlob(blobId));
  const missing: number[] = [];
  for (let idx = 0; idx < total; idx++) {
    if (!have.has(chunkKey(blobId, idx))) missing.push(idx);
  }
  return missing;
}

/**
 * Reassembles the file from local chunks. Returns null when a chunk is missing.
 */
export async function readBlob(
  blobId: string,
  total: number,
  mimeType: string,
  key: CryptoKey | null
): Promise<Blob | null> {
  const parts: ArrayBuffer[] = [];
  for (let idx = 0; idx < total; idx++) {
    const rec = await getRecord(chunkKey(blobId, idx));
    if (!rec) return null;
    if (rec.enc) {
      if (!key) throw new Error('Príloha je zašifrovaná – odomkni trezor.');
      parts.push(await decryptChunk(key, rec.data));
    } else {
      parts.push(rec.data);
    }
  }
  return new Blob(parts, { type: mimeType || 'application/octet-stream' });
}

/** Stores an encrypted chunk downloaded from the server (already uploaded). */
export async function putDownloadedChunk(
  blobId: string,
  idx: number,
  total: number,
  data: ArrayBuffer
): Promise<void> {
  await putRecord({ key: chunkKey(blobId, idx), blobId, idx, total, enc: true, data });
}

/** Chunks waiting for upload (keys only, data is read one by one). */
export async function listPendingChunks(): Promise<PendingChunkRef[]> {
  const db = await requireDb();
  const tx = db.transaction(BLOB_CHUNK_STORE, 'readonly');
  const keys = await requestToPromise(
    tx.objectStore(BLOB_CHUNK_STORE).index('pending').getAllKeys()
  );
  return keys.map((k) => {
    const key = String(k);
    const sep = key.lastIndexOf(':');
    return { key, blobId: key.slice(0, sep), idx: Number(key.slice(sep + 1)), total: 0 };
  });
}

/** Reads one pending chunk for upload; null when it was deleted meanwhile. */
export async function readChunkForUpload(
  key: string
): Promise<{ blobId: string; idx: number; total: number; data: ArrayBuffer } | null> {
  const rec = await getRecord(key);
  if (!rec || !rec.enc) return null;
  return { blobId: rec.blobId, idx: rec.idx, total: rec.total, data: rec.data };
}

export async function markChunkUploaded(key: string): Promise<void> {
  const rec = await getRecord(key);
  if (!rec || !rec.pending) return;
  delete rec.pending;
  await putRecord(rec);
}

/** Deletes all local chunks of a file. */
export async function deleteBlobLocal(blobId: string): Promise<void> {
  const keys = await getKeysForBlob(blobId);
  if (keys.length === 0) return;
  const db = await requireDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(BLOB_CHUNK_STORE, 'readwrite');
    const store = tx.objectStore(BLOB_CHUNK_STORE);
    for (const k of keys) store.delete(k);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Re-encrypts every local chunk with a new key (vault created or key changed).
 * All chunks become pending so the server gets the newly encrypted copy.
 */
export async function reencryptAllBlobs(
  oldKey: CryptoKey | null,
  newKey: CryptoKey
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const tx = db.transaction(BLOB_CHUNK_STORE, 'readonly');
  const keys = (await requestToPromise(tx.objectStore(BLOB_CHUNK_STORE).getAllKeys())).map(
    String
  );
  for (const key of keys) {
    const rec = await getRecord(key);
    if (!rec) continue;
    let plain: ArrayBuffer;
    try {
      if (rec.enc) {
        if (!oldKey) continue;
        plain = await decryptChunk(oldKey, rec.data);
      } else {
        plain = rec.data;
      }
    } catch {
      continue;
    }
    await putRecord({
      ...rec,
      enc: true,
      data: await encryptChunk(newKey, plain),
      pending: 1
    });
  }
}

export async function clearBlobStore(): Promise<void> {
  try {
    localStorage.removeItem(REMOTE_DELETE_QUEUE_KEY);
  } catch {
    // ignore
  }
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(BLOB_CHUNK_STORE, 'readwrite');
    tx.objectStore(BLOB_CHUNK_STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ---- files to delete on the server at the next sync ----

export function readRemoteDeleteQueue(): string[] {
  try {
    const raw = localStorage.getItem(REMOTE_DELETE_QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function queueRemoteDelete(blobIds: string[]): void {
  if (blobIds.length === 0) return;
  const set = new Set(readRemoteDeleteQueue());
  for (const id of blobIds) set.add(id);
  try {
    localStorage.setItem(REMOTE_DELETE_QUEUE_KEY, JSON.stringify(Array.from(set)));
  } catch {
    // ignore
  }
}

export function removeFromRemoteDeleteQueue(blobIds: string[]): void {
  const done = new Set(blobIds);
  const rest = readRemoteDeleteQueue().filter((id) => !done.has(id));
  try {
    localStorage.setItem(REMOTE_DELETE_QUEUE_KEY, JSON.stringify(rest));
  } catch {
    // ignore
  }
}
