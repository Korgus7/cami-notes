import {
  BiometryType,
  biometricCipher,
  checkStatus
} from '@tauri-apps/plugin-biometric';
import { runningInTauri } from '$lib/tauri/panel';
import { base64ToBytes, bytesToBase64, importAesGcmKey } from '$lib/crypto/e2ee';

export interface BiometricAvailability {
  available: boolean;
  label: string;
}

/**
 * Checks whether Android/mobile biometric hardware is enrolled and usable.
 * Always returns `{ available: false }` on Windows desktop or plain browser.
 */
export async function checkBiometricAvailability(
  isDesktop: boolean
): Promise<BiometricAvailability> {
  if (!runningInTauri() || isDesktop) {
    return { available: false, label: 'Biometria' };
  }

  try {
    const status = await checkStatus();
    if (!status.isAvailable) {
      return { available: false, label: 'Biometria' };
    }
    const label =
      status.biometryType === BiometryType.FaceID
        ? 'Tvár / Biometria'
        : status.biometryType === BiometryType.Iris
          ? 'Dúhovka / Biometria'
          : 'Odtlačok prsta';
    return { available: true, label };
  } catch {
    return { available: false, label: 'Biometria' };
  }
}

/**
 * Encrypts the raw 256-bit Master Key inside Android Keystore gated by biometric prompt.
 */
export async function wrapMasterKeyWithBiometric(
  rawMasterKeyBytes: Uint8Array<ArrayBuffer>
): Promise<string> {
  const payload = bytesToBase64(rawMasterKeyBytes);
  const result = await biometricCipher('Povoliť odomykanie odtlačkom prsta', {
    title: 'Poznámky',
    subtitle: 'Aktivácia odomykania biometriou',
    cancelTitle: 'Zrušiť',
    allowDeviceCredential: true,
    dataToEncrypt: payload
  });
  return result.data;
}

/**
 * Prompts biometric authentication via Android Keystore and unwraps the E2EE Master Key.
 */
export async function unwrapMasterKeyWithBiometric(
  encryptedBlob: string
): Promise<CryptoKey> {
  const result = await biometricCipher('Odomknúť zašifrované poznámky', {
    title: 'Odomknúť Poznámky',
    subtitle: 'Prilož prst pre odomknutie trezoru',
    cancelTitle: 'Použiť heslo',
    allowDeviceCredential: true,
    dataToDecrypt: encryptedBlob
  });

  const rawBytes = base64ToBytes(result.data);
  const key = await importAesGcmKey(rawBytes);
  rawBytes.fill(0);
  return key;
}
