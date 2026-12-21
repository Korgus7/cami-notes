import type { EncryptedNoteRecord, Note, NoteCipherPayload } from '$lib/types';

const PBKDF2_ITERATIONS = 310_000;
const VAULT_VERIFIER_PLAINTEXT = 'CAMI_NOTES_VAULT_V1';
// Crockford-like unambiguous alphabet (no 0/O, 1/I/L)
const RECOVERY_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(length);
  const bytes = new Uint8Array(buffer);
  crypto.getRandomValues(bytes);
  return bytes;
}

/**
 * Generates a 24-byte (192-bit) Base64 salt (>= 32 chars, satisfies PHP API min 16 chars).
 */
export function generateKdfSalt(): string {
  return bytesToBase64(randomBytes(24));
}

/**
 * Generates a high-entropy 32-char Recovery Key formatted as 8 groups of 4 chars:
 * e.g. ABCD-EFGH-JKLM-NPQR-STUV-WXYZ-2345-6789 (~160 bits of entropy).
 */
export function generateRecoveryKey(): string {
  const bytes = randomBytes(32);
  const chars: string[] = [];
  for (let i = 0; i < 32; i++) {
    chars.push(RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length]);
  }
  const groups: string[] = [];
  for (let i = 0; i < 32; i += 4) {
    groups.push(chars.slice(i, i + 4).join(''));
  }
  return groups.join('-');
}

export function normalizeRecoveryKey(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Derives raw 256-bit Master Key bytes from user password + kdf_salt using PBKDF2-SHA256.
 */
export async function deriveMasterKeyBytes(
  password: string,
  kdfSalt: string
): Promise<Uint8Array<ArrayBuffer>> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const saltBytes = textEncoder.encode(kdfSalt);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256'
    },
    keyMaterial,
    256
  );

  return new Uint8Array(bits);
}

/**
 * Imports raw 256-bit bytes as a non-extractable AES-GCM-256 CryptoKey.
 */
export async function importAesGcmKey(rawBytes: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    rawBytes,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Derives a 256-bit wrapping CryptoKey from a Recovery Key + kdfSalt.
 */
async function deriveRecoveryWrappingKey(
  recoveryKey: string,
  kdfSalt: string
): Promise<CryptoKey> {
  const normalized = normalizeRecoveryKey(recoveryKey);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(normalized),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: textEncoder.encode(`recovery:${kdfSalt}`),
      iterations: 100_000,
      hash: 'SHA-256'
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptRaw(
  key: CryptoKey,
  plaintext: Uint8Array<ArrayBuffer>
): Promise<{ ciphertext: string; iv: string }> {
  const iv = randomBytes(12);
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return {
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    iv: bytesToBase64(iv)
  };
}

async function decryptRaw(
  key: CryptoKey,
  ciphertextB64: string,
  ivB64: string
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = base64ToBytes(ivB64);
  const ciphertext = base64ToBytes(ciphertextB64);
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return new Uint8Array(decrypted);
}

/**
 * Creates a verifier blob so offline unlock can immediately check whether a password/key is valid.
 */
export async function createVaultVerifier(
  masterKey: CryptoKey
): Promise<{ ciphertext: string; iv: string }> {
  const encoded = textEncoder.encode(VAULT_VERIFIER_PLAINTEXT);
  const buf = new ArrayBuffer(encoded.byteLength);
  new Uint8Array(buf).set(encoded);
  return encryptRaw(masterKey, new Uint8Array(buf));
}

export async function verifyMasterKey(
  masterKey: CryptoKey,
  verifierCt: string,
  verifierIv: string
): Promise<boolean> {
  try {
    const plain = await decryptRaw(masterKey, verifierCt, verifierIv);
    return textDecoder.decode(plain) === VAULT_VERIFIER_PLAINTEXT;
  } catch {
    return false;
  }
}

/**
 * Wraps the raw 256-bit Master Key using the user's Recovery Key.
 */
export async function wrapMasterKeyWithRecovery(
  masterKeyBytes: Uint8Array<ArrayBuffer>,
  recoveryKey: string,
  kdfSalt: string
): Promise<{ ciphertext: string; iv: string }> {
  const wrapKey = await deriveRecoveryWrappingKey(recoveryKey, kdfSalt);
  return encryptRaw(wrapKey, masterKeyBytes);
}

/**
 * Unwraps the Master Key using the user's Recovery Key. Throws if Recovery Key is invalid.
 */
export async function unwrapMasterKeyWithRecovery(
  wrappedCt: string,
  wrappedIv: string,
  recoveryKey: string,
  kdfSalt: string
): Promise<CryptoKey> {
  const wrapKey = await deriveRecoveryWrappingKey(recoveryKey, kdfSalt);
  const rawMk = await decryptRaw(wrapKey, wrappedCt, wrappedIv);
  const cryptoKey = await importAesGcmKey(rawMk);
  rawMk.fill(0);
  return cryptoKey;
}

/**
 * Encrypts a Note into an EncryptedNoteRecord ready for IndexedDB and sync.php.
 */
export async function encryptNote(
  note: Note,
  masterKey: CryptoKey
): Promise<EncryptedNoteRecord> {
  const payload: NoteCipherPayload = {
    v: 1,
    title: note.purged ? '' : note.title,
    content: note.purged ? '' : note.content,
    tags: note.purged ? [] : note.tags,
    pinned: note.purged ? false : note.pinned,
    sortOrder: !note.purged && typeof note.sortOrder === 'number' ? note.sortOrder : undefined,
    secret: !note.purged && note.secret ? true : undefined,
    purged: note.purged ? true : undefined,
    color: !note.purged && note.color && note.color !== 'default' ? note.color : undefined,
    attachments:
      !note.purged && note.attachments && note.attachments.length > 0 ? note.attachments : undefined,
    reminder_at: !note.purged && typeof note.reminder_at === 'number' ? note.reminder_at : null,
    created_at: note.created_at
  };

  const encoded = textEncoder.encode(JSON.stringify(payload));
  const buf = new ArrayBuffer(encoded.byteLength);
  new Uint8Array(buf).set(encoded);

  const { ciphertext, iv } = await encryptRaw(masterKey, new Uint8Array(buf));

  return {
    id: note.id,
    ciphertext,
    iv,
    updated_at: note.updated_at,
    deleted: Boolean(note.deleted),
    dirty: note.dirty ?? true
  };
}

/**
 * Decrypts an EncryptedNoteRecord back into an in-memory Note.
 */
export async function decryptNote(
  record: EncryptedNoteRecord,
  masterKey: CryptoKey
): Promise<Note> {
  const plainBytes = await decryptRaw(masterKey, record.ciphertext, record.iv);
  const parsed = JSON.parse(textDecoder.decode(plainBytes)) as Partial<NoteCipherPayload>;

  return {
    id: record.id,
    title: typeof parsed.title === 'string' ? parsed.title : '',
    content: typeof parsed.content === 'string' ? parsed.content : '',
    tags: Array.isArray(parsed.tags)
      ? parsed.tags.filter((t): t is string => typeof t === 'string')
      : [],
    pinned: Boolean(parsed.pinned),
    sortOrder:
      typeof parsed.sortOrder === 'number' && Number.isFinite(parsed.sortOrder)
        ? parsed.sortOrder
        : undefined,
    secret: Boolean(parsed.secret),
    purged: Boolean(parsed.purged),
    color: parsed.color ?? 'default',
    attachments: Array.isArray(parsed.attachments)
      ? parsed.attachments.filter(
          (a): a is NonNullable<NoteCipherPayload['attachments']>[number] =>
            Boolean(
              a &&
                typeof a.id === 'string' &&
                (typeof a.dataUrl === 'string' || typeof a.blobId === 'string')
            )
        )
      : [],
    reminder_at: typeof parsed.reminder_at === 'number' ? parsed.reminder_at : null,
    created_at: typeof parsed.created_at === 'number' ? parsed.created_at : record.updated_at,
    updated_at: Number(record.updated_at),
    deleted: Boolean(record.deleted),
    dirty: Boolean(record.dirty)
  };
}
