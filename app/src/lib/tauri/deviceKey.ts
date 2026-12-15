import { invoke } from '@tauri-apps/api/core';
import { base64ToBytes, bytesToBase64, importAesGcmKey } from '$lib/crypto/e2ee';

/** Encrypts the Master Key with Windows DPAPI (bound to this Windows user account). */
export async function wrapMasterKeyWithDevice(
  rawMasterKeyBytes: Uint8Array<ArrayBuffer>
): Promise<string> {
  const blob = await invoke<number[]>('protect_device_key', {
    data: Array.from(rawMasterKeyBytes)
  });
  return bytesToBase64(new Uint8Array(blob));
}

export async function unwrapMasterKeyWithDevice(wrapped: string): Promise<CryptoKey> {
  const raw = await invoke<number[]>('unprotect_device_key', {
    data: Array.from(base64ToBytes(wrapped))
  });
  const bytes = new Uint8Array(raw);
  const key = await importAesGcmKey(bytes);
  bytes.fill(0);
  raw.fill(0);
  return key;
}
