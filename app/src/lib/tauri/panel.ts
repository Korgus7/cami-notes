import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import type { DockEdge, PanelState } from '$lib/types';

export function runningInTauri(): boolean {
  try {
    return isTauri();
  } catch {
    return false;
  }
}

export async function getPanelState(): Promise<PanelState> {
  if (!runningInTauri()) {
    return {
      edge: 'right',
      alwaysOnTop: false,
      collapsed: false,
      shortcutActive: false,
      shortcutLabel: 'Alt + N',
      isDesktop: false
    };
  }
  return invoke<PanelState>('get_panel_state');
}

export async function dockWindow(edge: DockEdge, width?: number): Promise<PanelState | null> {
  if (!runningInTauri()) return null;
  return invoke<PanelState>('dock_window', { edge, width: width ?? null });
}

export async function setPanelCollapsed(
  collapsed: boolean,
  tabStripHeight?: number
): Promise<PanelState | null> {
  if (!runningInTauri()) return null;
  return invoke<PanelState>('set_panel_collapsed', {
    collapsed,
    tabStripHeight: tabStripHeight ?? null
  });
}

export async function setAlwaysOnTop(alwaysOnTop: boolean): Promise<PanelState | null> {
  if (!runningInTauri()) return null;
  return invoke<PanelState>('set_always_on_top', { alwaysOnTop });
}

export async function hideWindow(): Promise<void> {
  if (!runningInTauri()) return;
  await invoke('hide_window');
}

export async function quitApp(): Promise<void> {
  if (!runningInTauri()) return;
  await invoke('quit_app');
}

export async function getAutostart(): Promise<boolean> {
  if (!runningInTauri()) return false;
  try {
    return await invoke<boolean>('get_autostart');
  } catch {
    return false;
  }
}

export async function setAutostart(enabled: boolean): Promise<boolean> {
  if (!runningInTauri()) return false;
  return invoke<boolean>('set_autostart', { enabled });
}

export async function requestUserAttention(active: boolean): Promise<void> {
  if (!runningInTauri()) return;
  try {
    await invoke('request_user_attention', { active });
  } catch {
    // ignore on unsupported platforms
  }
}

export async function openExternalUrl(url: string): Promise<void> {
  if (runningInTauri()) {
    await openUrl(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export async function listenPanelState(
  handler: (state: PanelState) => void
): Promise<UnlistenFn> {
  if (!runningInTauri()) return () => {};
  return listen<PanelState>('panel-state-changed', (event) => {
    handler(event.payload);
  });
}

export async function listenPanelShown(handler: () => void): Promise<UnlistenFn> {
  if (!runningInTauri()) return () => {};
  return listen('panel-shown', () => handler());
}

/**
 * Starts a native drag of an attachment out of the app (Windows desktop).
 * Resolves `true` when dropped, `false` when cancelled or unsupported.
 */
export async function startAttachmentDrag(name: string, dataUrl: string): Promise<boolean> {
  if (!runningInTauri()) return false;
  return invoke<boolean>('start_attachment_drag', { name, data: dataUrl });
}
