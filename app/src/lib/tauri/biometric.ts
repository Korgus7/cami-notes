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

function extractErrorMeta(err: unknown): { code: string; message: string } {
  if (typeof err === 'string') {
    return { code: '', message: err };
  }
  if (err && typeof err === 'object') {
    const obj = err as { code?: unknown; message?: unknown };
    return {
      code: typeof obj.code === 'string' ? obj.code : '',
      message: typeof obj.message === 'string' ? obj.message : String(err)
    };
  }
  return { code: '', message: String(err ?? '') };
}

export function isBiometricCancelError(err: unknown): boolean {
  const { code, message } = extractErrorMeta(err);
  const lowerCode = code.toLowerCase();
  const lowerMsg = message.toLowerCase();
  return (
    lowerCode === 'usercancel' ||
    lowerCode === 'systemcancel' ||
    lowerMsg.includes('cancel')
  );
}

export function formatBiometricError(err: unknown, context: 'enroll' | 'unlock'): string {
  const { code, message } = extractErrorMeta(err);
  const lowerCode = code.toLowerCase();

  if (lowerCode === 'biometrylockout') {
    return 'Príliš veľa neúspešných pokusov. Použi heslo alebo chvíľu počkaj.';
  }
  if (lowerCode === 'biometrynotenrolled') {
    return 'V telefóne nie je pridaný žiadny odtlačok prsta. Pridaj ho v nastaveniach Androidu.';
  }
  if (lowerCode === 'biometrynotavailable') {
    return 'Biometrický senzor momentálne nie je dostupný.';
  }
  if (lowerCode === 'authenticationfailed') {
    return 'Odtlačok prsta nebol rozpoznaný. Skús znova alebo použi heslo.';
  }
  if (message.toLowerCase().includes('keypermanentlyinvalidated') || message.toLowerCase().includes('decrypt')) {
    return 'Biometrický kľúč už nie je platný (zmenili sa odtlačky v telefóne). Odomkni heslom a zapni odtlačok znova.';
  }

  const base =
    context === 'enroll'
      ? 'Nepodarilo sa aktivovať odomykanie odtlačkom prsta.'
      : 'Odomknutie odtlačkom prsta zlyhalo. Použi heslo.';
  return message ? `${base} (${message})` : base;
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
 * Encrypts the raw 256-bit Master Key inside Android Keystore gated by strong biometric prompt.
 * Note: `allowDeviceCredential` MUST be false for Android CryptoObject/Keystore BIOMETRIC_STRONG keys
 * so that `cancelTitle` works and `BiometricPrompt.authenticate(promptInfo, cryptoObject)` does not throw.
 */
export async function wrapMasterKeyWithBiometric(
  rawMasterKeyBytes: Uint8Array<ArrayBuffer>
): Promise<string> {
  const payload = bytesToBase64(rawMasterKeyBytes);
  const result = await biometricCipher('Povoliť odomykanie odtlačkom prsta', {
    title: 'Poznámky',
    subtitle: 'Aktivácia odomykania biometriou',
    cancelTitle: 'Zrušiť',
    allowDeviceCredential: false,
    confirmationRequired: false,
    dataToEncrypt: payload
  });
  if (!result?.data) {
    throw new Error('Biometrické šifrovanie nevrátilo dáta.');
  }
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
    allowDeviceCredential: false,
    confirmationRequired: false,
    dataToDecrypt: encryptedBlob
  });

  if (!result?.data) {
    throw new Error('Biometrické dešifrovanie nevrátilo dáta.');
  }
  const rawBytes = base64ToBytes(result.data);
  const key = await importAesGcmKey(rawBytes);
  rawBytes.fill(0);
  return key;
}
