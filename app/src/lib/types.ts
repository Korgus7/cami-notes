export type DockEdge = 'right' | 'left';
export type ThemeMode = 'system' | 'dark' | 'light';
export type EditorViewMode = 'write' | 'preview' | 'split';
/** Custom hex color (e.g. "#fef08a") or 'default' */
export type NoteColor = string;

export interface NoteAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  /** Older attachments: whole file embedded in the note as a data URL. */
  dataUrl?: string;
  /** Newer attachments: file stored separately in 4 MB chunks (local IndexedDB + sync blob.php). */
  blobId?: string;
  /** Number of chunks of the stored file (with blobId). */
  chunks?: number;
  created_at: number;
}

/**
 * Decrypted note kept in memory while the vault is unlocked.
 * Matches ZADANIE.md sync schema (UUID id, updated_at ms, soft-delete deleted).
 */
export interface Note {
  id: string;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
  sortOrder?: number;
  secret?: boolean;
  purged?: boolean;
  color?: NoteColor;
  attachments?: NoteAttachment[];
  reminder_at?: number | null;
  created_at: number;
  updated_at: number;
  deleted: boolean;
  dirty?: boolean;
}

/**
 * Encrypted envelope persisted in IndexedDB and synced with sync.php.
 */
export interface EncryptedNoteRecord {
  id: string;
  ciphertext: string;
  iv: string;
  updated_at: number;
  deleted: boolean;
  dirty: boolean;
}

/**
 * Plaintext payload serialized inside AES-GCM ciphertext.
 */
export interface NoteCipherPayload {
  v: 1;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
  sortOrder?: number;
  secret?: boolean;
  purged?: boolean;
  color?: NoteColor;
  attachments?: NoteAttachment[];
  reminder_at?: number | null;
  created_at: number;
}

export interface VaultMeta {
  /** 'none' = Phase 1 plaintext local mode; 'local' = offline E2EE only; 'synced' = E2EE + PHP API */
  mode: 'none' | 'local' | 'synced';
  apiBaseUrl: string;
  username: string | null;
  token: string | null;
  kdfSalt: string | null;
  /** AES-GCM encrypted verifier ("CAMI_NOTES_VAULT_V1") to validate unlock key */
  verifierCt: string | null;
  verifierIv: string | null;
  /** Master key wrapped with Recovery Key so forgotten password can still unlock vault */
  recoveryWrappedMkCt: string | null;
  recoveryWrappedMkIv: string | null;
  /** Android Keystore biometric-cipher encrypted Master Key blob (mobile opt-in) */
  biometricWrappedMk: string | null;
  /** Windows DPAPI encrypted Master Key blob (automatic unlock on this computer, opt-in) */
  deviceWrappedMk: string | null;
  lastSyncAt: number;
  lastSyncSuccessAt: number | null;
}

export type SyncStatus =
  | { state: 'idle'; message: string }
  | { state: 'syncing'; message: string }
  | { state: 'synced'; message: string; at: number }
  | { state: 'offline'; message: string }
  | { state: 'error'; message: string; authExpired?: boolean };

export interface PanelState {
  edge: DockEdge;
  alwaysOnTop: boolean;
  collapsed: boolean;
  shortcutActive: boolean;
  shortcutLabel: string;
  isDesktop: boolean;
}

export interface AppPrefs {
  theme: ThemeMode;
  edge: DockEdge;
  alwaysOnTop: boolean;
  editorMode: EditorViewMode;
  lastSelectedNoteId: string | null;
  fontSize: number;
  /** Desired autostart state; null = never decided (installer updates wipe the registry entry) */
  autostart: boolean | null;
}
