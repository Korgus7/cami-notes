import type { EncryptedNoteRecord, Note, VaultMeta } from '$lib/types';
import { decryptNote } from '$lib/crypto/e2ee';
import {
  getAllEncryptedRecords,
  putEncryptedRecordsBatch
} from '$lib/storage/notesDb';
import { apiSyncPull, apiSyncPush, type SyncPushPayloadItem } from '$lib/sync/api';

export interface SyncResult {
  pulledCount: number;
  pushedCount: number;
  decryptFailedCount: number;
  nextLastSyncAt: number;
  syncedAt: number;
  /** Newly decrypted remote notes that won conflict resolution and should update in-memory state */
  updatedNotes: Note[];
}

const CLOCK_SKEW_OVERLAP_MS = 5 * 60 * 1000;

/**
 * Bidirectional offline-first E2EE sync with PHP backend (`sync.php`).
 * Conflict resolution: last-write-wins based on `updated_at` (epoch ms).
 */
export async function runBidirectionalSync(
  meta: VaultMeta,
  masterKey: CryptoKey,
  options: { forceFullPull?: boolean } = {}
): Promise<SyncResult> {
  if (meta.mode !== 'synced' || !meta.token) {
    throw new Error('Synchronizácia nie je pripojená k účtu');
  }

  // 1. Snapshot current local encrypted envelopes
  const localRecords = await getAllEncryptedRecords();
  const localById = new Map<string, EncryptedNoteRecord>(
    localRecords.map((r) => [r.id, r])
  );

  // 2. PULL remote changes (with 5-min clock-skew overlap, or full pull on manual sync)
  const sinceMs = options.forceFullPull
    ? 0
    : Math.max(0, meta.lastSyncAt - CLOCK_SKEW_OVERLAP_MS);
  const pullRes = await apiSyncPull(meta.apiBaseUrl, meta.token, sinceMs);
  let maxRemoteUpdatedAt = meta.lastSyncAt;

  const toPersistLocally: EncryptedNoteRecord[] = [];
  const updatedNotes: Note[] = [];
  let pulledCount = 0;
  let decryptFailedCount = 0;

  for (const remote of pullRes.notes) {
    if (remote.updated_at > maxRemoteUpdatedAt) {
      maxRemoteUpdatedAt = remote.updated_at;
    }

    const local = localById.get(remote.id);

    if (!local || remote.updated_at > local.updated_at) {
      // Remote wins -> persist locally as clean and decrypt for UI
      const mergedRecord: EncryptedNoteRecord = {
        id: remote.id,
        ciphertext: remote.ciphertext,
        iv: remote.iv,
        updated_at: remote.updated_at,
        deleted: remote.deleted,
        dirty: false
      };
      toPersistLocally.push(mergedRecord);
      localById.set(remote.id, mergedRecord);
      pulledCount++;

      try {
        const decrypted = await decryptNote(mergedRecord, masterKey);
        updatedNotes.push(decrypted);
      } catch (err) {
        decryptFailedCount++;
        console.warn(`Unable to decrypt synced note ${remote.id}:`, err);
      }
    } else if (remote.updated_at === local.updated_at && local.dirty) {
      // Same timestamp -> already in sync on server
      const cleanRecord: EncryptedNoteRecord = { ...local, dirty: false };
      toPersistLocally.push(cleanRecord);
      localById.set(remote.id, cleanRecord);
    }
    // If local.updated_at > remote.updated_at, local wins and stays dirty for step 3
  }

  if (toPersistLocally.length > 0) {
    await putEncryptedRecordsBatch(toPersistLocally);
  }

  // 3. PUSH all dirty local encrypted records
  const dirtyRecords = Array.from(localById.values()).filter((r) => r.dirty);
  let pushedCount = 0;

  if (dirtyRecords.length > 0) {
    const payload: SyncPushPayloadItem[] = dirtyRecords.map((r) => ({
      id: r.id,
      ciphertext: r.ciphertext,
      iv: r.iv,
      updated_at: r.updated_at,
      deleted: r.deleted ? 1 : 0
    }));

    const pushRes = await apiSyncPush(meta.apiBaseUrl, meta.token, payload);
    if (pushRes.ok) {
      pushedCount = dirtyRecords.length;

      // Re-read IndexedDB before clearing `dirty` so edits made during the network call stay dirty
      const freshRecords = await getAllEncryptedRecords();
      const pushedTimestamps = new Map(dirtyRecords.map((r) => [r.id, r.updated_at]));
      const toMarkClean: EncryptedNoteRecord[] = [];

      for (const rec of freshRecords) {
        const pushedTs = pushedTimestamps.get(rec.id);
        if (pushedTs !== undefined && rec.updated_at === pushedTs && rec.dirty) {
          toMarkClean.push({ ...rec, dirty: false });
        }
      }

      if (toMarkClean.length > 0) {
        await putEncryptedRecordsBatch(toMarkClean);
      }
    }
  }

  return {
    pulledCount,
    pushedCount,
    decryptFailedCount,
    nextLastSyncAt: maxRemoteUpdatedAt,
    syncedAt: Date.now(),
    updatedNotes
  };
}
