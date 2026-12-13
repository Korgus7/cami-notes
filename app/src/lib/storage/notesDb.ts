import type { EncryptedNoteRecord, Note } from '$lib/types';
import { decryptNote, encryptNote } from '$lib/crypto/e2ee';

const DB_NAME = 'cami_notes_db';
const DB_VERSION = 2;
const PLAIN_STORE = 'notes';
const ENCRYPTED_STORE = 'encrypted_notes';
const FALLBACK_PLAIN_KEY = 'cami_notes_fallback_v1';
const FALLBACK_ENC_KEY = 'cami_notes_enc_fallback_v1';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(PLAIN_STORE)) {
            const store = db.createObjectStore(PLAIN_STORE, { keyPath: 'id' });
            store.createIndex('updated_at', 'updated_at', { unique: false });
            store.createIndex('deleted', 'deleted', { unique: false });
          }
          if (!db.objectStoreNames.contains(ENCRYPTED_STORE)) {
            const encStore = db.createObjectStore(ENCRYPTED_STORE, { keyPath: 'id' });
            encStore.createIndex('updated_at', 'updated_at', { unique: false });
            encStore.createIndex('dirty', 'dirty', { unique: false });
          }
        };

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => {
          console.warn('IndexedDB unavailable, falling back to localStorage:', request.error);
          resolve(null);
        };
      } catch (err) {
        console.warn('IndexedDB init error:', err);
        resolve(null);
      }
    });
  }
  return dbPromise;
}

function readFallback<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeFallback<T>(key: string, items: T[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch (err) {
    console.error('Failed to persist fallback storage:', err);
  }
}

export function normalizeTag(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '-')
    .toLowerCase()
    .slice(0, 32);
}

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function createEmptyNote(partial: Partial<Note> = {}): Note {
  const now = Date.now();
  return {
    id: partial.id ?? generateUuid(),
    title: partial.title ?? '',
    content: partial.content ?? '',
    tags: partial.tags ?? [],
    pinned: partial.pinned ?? false,
    color: partial.color ?? 'default',
    created_at: partial.created_at ?? now,
    updated_at: partial.updated_at ?? now,
    deleted: partial.deleted ?? false,
    dirty: true
  };
}

function sanitizeNote(note: Note): Note {
  return {
    id: note.id,
    title: note.title,
    content: note.content,
    tags: Array.from(new Set(note.tags.map(normalizeTag).filter(Boolean))),
    pinned: Boolean(note.pinned),
    color: note.color ?? 'default',
    created_at: note.created_at,
    updated_at: note.updated_at,
    deleted: Boolean(note.deleted),
    dirty: note.dirty ?? true
  };
}

// ============================================================
// Plaintext local store (used only before E2EE is configured)
// ============================================================

export async function getAllPlainNotes(): Promise<Note[]> {
  const db = await openDb();
  if (!db) return readFallback<Note>(FALLBACK_PLAIN_KEY);

  return new Promise((resolve, reject) => {
    const tx = db.transaction(PLAIN_STORE, 'readonly');
    const req = tx.objectStore(PLAIN_STORE).getAll();
    req.onsuccess = () => resolve((req.result as Note[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

export async function savePlainNote(note: Note): Promise<void> {
  const clean = sanitizeNote(note);
  const db = await openDb();
  if (!db) {
    const all = readFallback<Note>(FALLBACK_PLAIN_KEY);
    const idx = all.findIndex((n) => n.id === clean.id);
    if (idx >= 0) all[idx] = clean;
    else all.push(clean);
    writeFallback(FALLBACK_PLAIN_KEY, all);
    return;
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction(PLAIN_STORE, 'readwrite');
    tx.objectStore(PLAIN_STORE).put(clean);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deletePlainNotePermanently(id: string): Promise<void> {
  const db = await openDb();
  if (!db) {
    writeFallback(
      FALLBACK_PLAIN_KEY,
      readFallback<Note>(FALLBACK_PLAIN_KEY).filter((n) => n.id !== id)
    );
    return;
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction(PLAIN_STORE, 'readwrite');
    tx.objectStore(PLAIN_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearPlainNotesStore(): Promise<void> {
  localStorage.removeItem(FALLBACK_PLAIN_KEY);
  const db = await openDb();
  if (!db) return;

  return new Promise((resolve, reject) => {
    const tx = db.transaction(PLAIN_STORE, 'readwrite');
    tx.objectStore(PLAIN_STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ============================================================
// Encrypted E2EE store (IndexedDB holds only ciphertext + iv)
// ============================================================

export async function getAllEncryptedRecords(): Promise<EncryptedNoteRecord[]> {
  const db = await openDb();
  if (!db) return readFallback<EncryptedNoteRecord>(FALLBACK_ENC_KEY);

  return new Promise((resolve, reject) => {
    const tx = db.transaction(ENCRYPTED_STORE, 'readonly');
    const req = tx.objectStore(ENCRYPTED_STORE).getAll();
    req.onsuccess = () => resolve((req.result as EncryptedNoteRecord[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

export async function putEncryptedRecord(record: EncryptedNoteRecord): Promise<void> {
  const db = await openDb();
  if (!db) {
    const all = readFallback<EncryptedNoteRecord>(FALLBACK_ENC_KEY);
    const idx = all.findIndex((r) => r.id === record.id);
    if (idx >= 0) all[idx] = record;
    else all.push(record);
    writeFallback(FALLBACK_ENC_KEY, all);
    return;
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction(ENCRYPTED_STORE, 'readwrite');
    tx.objectStore(ENCRYPTED_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function putEncryptedRecordsBatch(records: EncryptedNoteRecord[]): Promise<void> {
  if (records.length === 0) return;
  const db = await openDb();
  if (!db) {
    const map = new Map(readFallback<EncryptedNoteRecord>(FALLBACK_ENC_KEY).map((r) => [r.id, r]));
    for (const rec of records) map.set(rec.id, rec);
    writeFallback(FALLBACK_ENC_KEY, Array.from(map.values()));
    return;
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction(ENCRYPTED_STORE, 'readwrite');
    const store = tx.objectStore(ENCRYPTED_STORE);
    for (const rec of records) {
      store.put(rec);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteEncryptedRecordPermanently(id: string): Promise<void> {
  const db = await openDb();
  if (!db) {
    writeFallback(
      FALLBACK_ENC_KEY,
      readFallback<EncryptedNoteRecord>(FALLBACK_ENC_KEY).filter((r) => r.id !== id)
    );
    return;
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction(ENCRYPTED_STORE, 'readwrite');
    tx.objectStore(ENCRYPTED_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearEncryptedStore(): Promise<void> {
  localStorage.removeItem(FALLBACK_ENC_KEY);
  const db = await openDb();
  if (!db) return;

  return new Promise((resolve, reject) => {
    const tx = db.transaction(ENCRYPTED_STORE, 'readwrite');
    tx.objectStore(ENCRYPTED_STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Loads and decrypts all notes from the encrypted IndexedDB vault.
 */
export async function loadDecryptedNotes(
  masterKey: CryptoKey
): Promise<{ notes: Note[]; failedCount: number }> {
  const records = await getAllEncryptedRecords();
  const notes: Note[] = [];
  let failedCount = 0;

  for (const rec of records) {
    try {
      notes.push(await decryptNote(rec, masterKey));
    } catch (err) {
      failedCount++;
      console.warn(`Failed to decrypt note ${rec.id}:`, err);
    }
  }

  return { notes, failedCount };
}

/**
 * Saves a note either encrypted (when masterKey is provided) or plaintext (pre-vault mode).
 */
export async function persistNote(note: Note, masterKey: CryptoKey | null): Promise<void> {
  const clean = sanitizeNote(note);
  if (masterKey) {
    const record = await encryptNote(clean, masterKey);
    await putEncryptedRecord(record);
  } else {
    await savePlainNote(clean);
  }
}

export async function removeNotePermanently(
  id: string,
  isEncryptedVault: boolean
): Promise<void> {
  if (isEncryptedVault) {
    await deleteEncryptedRecordPermanently(id);
  } else {
    await deletePlainNotePermanently(id);
  }
}

/**
 * Migrates any existing Phase 1 plaintext notes into the E2EE encrypted store,
 * marks them dirty for sync, and wipes the plaintext store.
 */
export async function migratePlainNotesToEncrypted(
  masterKey: CryptoKey
): Promise<Note[]> {
  const plainNotes = await getAllPlainNotes();
  if (plainNotes.length === 0) return [];

  const records: EncryptedNoteRecord[] = [];
  const migrated: Note[] = [];

  for (const note of plainNotes) {
    const clean = sanitizeNote({ ...note, dirty: true });
    records.push(await encryptNote(clean, masterKey));
    migrated.push(clean);
  }

  await putEncryptedRecordsBatch(records);
  await clearPlainNotesStore();
  return migrated;
}

export async function seedWelcomeNoteIfEmpty(): Promise<Note[]> {
  const existing = await getAllPlainNotes();
  if (existing.length > 0) {
    return existing;
  }

  const now = Date.now();
  const welcome: Note = {
    id: generateUuid(),
    title: 'Vitaj v Poznámkach',
    content: [
      'Rýchle, bezpečné a **100 % offline** poznámky priamo pri okraji obrazovky.',
      '',
      '### Užitočné skratky',
      '- `Alt + N` – zobraziť alebo skryť bočný panel odkiaľkoľvek vo Windowse',
      '- `Ctrl + N` – vytvoriť novú poznámku',
      '- `Ctrl + K` – rýchle vyhľadávanie v poznámkach a štítkoch',
      '- `Ctrl + E` – prepnúť medzi editorom a náhľadom',
      '- `Ctrl + L` – zamknúť šifrovaný trezor',
      '',
      '### Úlohy (klikni na ne v náhľade)',
      '- [x] Spustiť poznámky ako bočný panel',
      '- [ ] Zapnúť E2EE šifrovanie alebo sa prihlásiť k synchronizácii (ikona štítu v hornej lište)',
      '- [ ] Uložiť si záložný kľúč (Recovery Key)',
      '',
      '> Všetky poznámky sa šifrujú výhradne v tvojom zariadení (AES-GCM 256-bit).'
    ].join('\n'),
    tags: ['uvod', 'tipy'],
    pinned: true,
    created_at: now,
    updated_at: now,
    deleted: false,
    dirty: true
  };

  await savePlainNote(welcome);
  return [welcome];
}
