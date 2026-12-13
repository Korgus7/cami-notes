import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { openExternalUrl, runningInTauri } from '$lib/tauri/panel';

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string;
  downloadUrl: string | null;
  assetName: string | null;
  assetSize: number | null;
  releaseNotes: string | null;
  platform: 'windows' | 'android' | 'other';
}

export interface UpdateDownloadProgress {
  downloaded: number;
  total: number | null;
  percent: number | null;
}

export async function getAppVersion(): Promise<string> {
  if (!runningInTauri()) return 'web';
  try {
    return await invoke<string>('get_app_version');
  } catch {
    return '';
  }
}

export async function checkForUpdate(): Promise<UpdateCheckResult> {
  if (!runningInTauri()) {
    throw new Error('Kontrola aktualizácií je dostupná len v nainštalovanej aplikácii.');
  }
  return invoke<UpdateCheckResult>('check_for_update');
}

export async function applyUpdate(info: UpdateCheckResult): Promise<void> {
  if (info.platform === 'windows' && info.downloadUrl) {
    await invoke('install_windows_update', {
      downloadUrl: info.downloadUrl,
      assetName: info.assetName
    });
    return;
  }

  // Android (downloads .apk via system browser/downloader) or fallback to GitHub Release page
  const targetUrl = info.downloadUrl || info.releaseUrl;
  await openExternalUrl(targetUrl);
}

export async function listenUpdateProgress(
  handler: (progress: UpdateDownloadProgress) => void
): Promise<UnlistenFn> {
  if (!runningInTauri()) return () => {};
  return listen<UpdateDownloadProgress>('update-download-progress', (event) => {
    handler(event.payload);
  });
}
