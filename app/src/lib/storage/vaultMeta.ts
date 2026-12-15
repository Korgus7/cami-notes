import type { VaultMeta } from '$lib/types';

const VAULT_META_KEY = 'cami_notes_vault_meta_v1';
export const DEFAULT_API_BASE_URL = 'https://notes.cami.sk';

export function getDefaultVaultMeta(): VaultMeta {
  return {
    mode: 'none',
    apiBaseUrl: DEFAULT_API_BASE_URL,
    username: null,
    token: null,
    kdfSalt: null,
    verifierCt: null,
    verifierIv: null,
    recoveryWrappedMkCt: null,
    recoveryWrappedMkIv: null,
    biometricWrappedMk: null,
    deviceWrappedMk: null,
    lastSyncAt: 0,
    lastSyncSuccessAt: null
  };
}

export function loadVaultMeta(): VaultMeta {
  try {
    const raw = localStorage.getItem(VAULT_META_KEY);
    if (!raw) return getDefaultVaultMeta();
    const parsed = JSON.parse(raw) as Partial<VaultMeta>;
    const def = getDefaultVaultMeta();
    return {
      mode: parsed.mode === 'local' || parsed.mode === 'synced' || parsed.mode === 'none'
        ? parsed.mode
        : def.mode,
      apiBaseUrl:
        typeof parsed.apiBaseUrl === 'string' && parsed.apiBaseUrl.trim()
          ? parsed.apiBaseUrl.trim().replace(/\/+$/, '')
          : def.apiBaseUrl,
      username: typeof parsed.username === 'string' ? parsed.username : null,
      token: typeof parsed.token === 'string' ? parsed.token : null,
      kdfSalt: typeof parsed.kdfSalt === 'string' ? parsed.kdfSalt : null,
      verifierCt: typeof parsed.verifierCt === 'string' ? parsed.verifierCt : null,
      verifierIv: typeof parsed.verifierIv === 'string' ? parsed.verifierIv : null,
      recoveryWrappedMkCt:
        typeof parsed.recoveryWrappedMkCt === 'string' ? parsed.recoveryWrappedMkCt : null,
      recoveryWrappedMkIv:
        typeof parsed.recoveryWrappedMkIv === 'string' ? parsed.recoveryWrappedMkIv : null,
      biometricWrappedMk:
        typeof parsed.biometricWrappedMk === 'string' ? parsed.biometricWrappedMk : null,
      deviceWrappedMk:
        typeof parsed.deviceWrappedMk === 'string' ? parsed.deviceWrappedMk : null,
      lastSyncAt: typeof parsed.lastSyncAt === 'number' ? parsed.lastSyncAt : 0,
      lastSyncSuccessAt:
        typeof parsed.lastSyncSuccessAt === 'number' ? parsed.lastSyncSuccessAt : null
    };
  } catch {
    return getDefaultVaultMeta();
  }
}

export function saveVaultMeta(meta: VaultMeta): void {
  try {
    localStorage.setItem(VAULT_META_KEY, JSON.stringify(meta));
  } catch (err) {
    console.error('Failed to persist vault metadata:', err);
  }
}

export function clearVaultMeta(): VaultMeta {
  const empty = getDefaultVaultMeta();
  saveVaultMeta(empty);
  return empty;
}
