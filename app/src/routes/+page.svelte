<script lang="ts">
  import { onMount } from 'svelte';
  import { pushState } from '$app/navigation';
  import { page } from '$app/state';
  import '../app.css';
  import type {
    AppPrefs,
    DockEdge,
    Note,
    NoteAttachment,
    PanelState,
    SyncStatus,
    ThemeMode,
    VaultMeta
  } from '$lib/types';
  import {
    clearEncryptedStore,
    clearPlainNotesStore,
    createEmptyNote,
    generateUuid,
    loadDecryptedNotes,
    migratePlainNotesToEncrypted,
    persistNote,
    removeNotePermanently,
    seedWelcomeNoteIfEmpty
  } from '$lib/storage/notesDb';
  import { clampFontSize, loadPrefs, savePrefs } from '$lib/storage/prefs';
  import { clearVaultMeta, loadVaultMeta, saveVaultMeta } from '$lib/storage/vaultMeta';
  import {
    createVaultVerifier,
    deriveMasterKeyBytes,
    generateKdfSalt,
    generateRecoveryKey,
    importAesGcmKey,
    unwrapMasterKeyWithRecovery,
    verifyMasterKey,
    wrapMasterKeyWithRecovery
  } from '$lib/crypto/e2ee';
  import { ApiError, apiLogin, apiRegister } from '$lib/sync/api';
  import { runBidirectionalSync } from '$lib/sync/syncEngine';
  import {
    dockWindow,
    getAutostart,
    getPanelState,
    hideWindow,
    listenPanelShown,
    listenPanelState,
    requestUserAttention,
    setAlwaysOnTop,
    setAutostart,
    setPanelCollapsed
  } from '$lib/tauri/panel';
  import { playReminderChime } from '$lib/utils/reminders';
  import {
    checkBiometricAvailability,
    formatBiometricError,
    isBiometricCancelError,
    unwrapMasterKeyWithBiometric,
    wrapMasterKeyWithBiometric
  } from '$lib/tauri/biometric';
  import { unwrapMasterKeyWithDevice, wrapMasterKeyWithDevice } from '$lib/tauri/deviceKey';
  import {
    applyUpdate,
    checkForUpdate,
    getAppVersion,
    listenUpdateProgress,
    type UpdateCheckResult
  } from '$lib/tauri/updater';
  import { takePendingAndroidActions } from '$lib/tauri/androidActions';
  import { attachmentFromDataUrl } from '$lib/utils/attachments';
  import {
    clearAttachmentUrlCache,
    discardAttachmentFiles,
    setAttachmentContext
  } from '$lib/utils/attachmentFiles.svelte';
  import { clearBlobStore, deleteBlobLocal, reencryptAllBlobs } from '$lib/storage/blobStore';
  import TopBar from '$lib/components/TopBar.svelte';
  import NotesList from '$lib/components/NotesList.svelte';
  import NoteEditor from '$lib/components/NoteEditor.svelte';
  import UnlockScreen from '$lib/components/UnlockScreen.svelte';
  import AccountModal from '$lib/components/AccountModal.svelte';
  import PeekingTabs from '$lib/components/PeekingTabs.svelte';

  let notes = $state<Note[]>([]);
  let loading = $state(true);
  let selectedNoteId = $state<string | null>(null);
  let compactView = $state<'list' | 'editor'>('list');

  let searchQuery = $state('');
  let selectedTag = $state<string | null>(null);
  let showTrash = $state(false);
  let searchInputEl = $state<HTMLInputElement | null>(null);

  let prefs = $state<AppPrefs>(loadPrefs());
  let systemPrefersDark = $state(false);
  let viewportWidth = $state(420);

  let panelState = $state<PanelState>({
    edge: 'right',
    alwaysOnTop: false,
    collapsed: false,
    shortcutActive: false,
    shortcutLabel: 'Alt + N',
    isDesktop: false
  });

  // Phase 2: E2EE Vault & Sync state
  let vaultMeta = $state<VaultMeta>(loadVaultMeta());
  let masterKey = $state<CryptoKey | null>(null);
  let showAccountModal = $state(false);
  let pendingRecoveryKey = $state<string | null>(null);
  let authBusy = $state(false);
  let authError = $state<string | null>(null);
  let unlockError = $state<string | null>(null);
  let syncStatus = $state<SyncStatus>({ state: 'idle', message: 'Lokálny režim' });

  // Phase 4: Mobile biometric & desktop autostart
  let biometricAvailable = $state(false);
  let biometricLabel = $state('Odtlačok prsta');
  let autostartEnabled = $state(false);

  // Automatic updates (GitHub Releases)
  let appVersion = $state('');
  let updateInfo = $state<UpdateCheckResult | null>(null);
  let updateChecking = $state(false);
  let updateInstalling = $state(false);
  let updateProgress = $state<number | null>(null);
  let updateError = $state<string | null>(null);
  let updateDismissed = $state(false);

  let saveStatus = $state<'saved' | 'saving'>('saved');
  let undoToast = $state<{ noteId: string; title: string } | null>(null);
  let ringingNoteIds = $state<string[]>([]);
  let autoRecordNoteId = $state<string | null>(null);
  let panelStateReady = $state(false);

  let pendingSaveNote: Note | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let syncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let androidCheckTimers: ReturnType<typeof setTimeout>[] = [];
  let androidActionBusy = false;
  let syncInFlight = false;
  let syncQueued = false;
  const chimeMeta = new Map<string, { count: number; lastAt: number }>();

  const isLocked = $derived(vaultMeta.mode !== 'none' && masterKey === null);
  const isWide = $derived(viewportWidth >= 700);

  const resolvedTheme = $derived<'dark' | 'light'>(
    prefs.theme === 'system'
      ? systemPrefersDark
        ? 'dark'
        : 'light'
      : prefs.theme
  );

  function compareActiveNotes(a: Note, b: Note): number {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const aHas = typeof a.sortOrder === 'number';
    const bHas = typeof b.sortOrder === 'number';
    if (aHas && bHas && a.sortOrder !== b.sortOrder) {
      return (a.sortOrder as number) - (b.sortOrder as number);
    }
    if (aHas !== bHas) {
      return aHas ? 1 : -1;
    }
    return b.updated_at - a.updated_at;
  }

  const activeNotes = $derived(notes.filter((n) => !n.deleted && !n.purged));
  const sortedActiveNotes = $derived([...activeNotes].sort(compareActiveNotes));
  const trashedNotes = $derived(notes.filter((n) => n.deleted && !n.purged));
  const dirtyCount = $derived(notes.filter((n) => n.dirty).length);

  const allTagsWithCounts = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const note of activeNotes) {
      for (const tag of note.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'sk'));
  });

  const allTagNames = $derived(allTagsWithCounts.map((t) => t.tag));

  const filteredNotes = $derived.by(() => {
    const base = showTrash ? trashedNotes : activeNotes;
    const query = searchQuery.trim().toLowerCase();
    const terms = query ? query.split(/\s+/).filter(Boolean) : [];

    return base
      .filter((note) => {
        if (!showTrash && selectedTag && !note.tags.includes(selectedTag)) {
          return false;
        }
        if (terms.length === 0) return true;
        const haystack = [
          note.title,
          note.content,
          ...note.tags.map((t) => `#${t}`)
        ]
          .join('\n')
          .toLowerCase();
        return terms.every((term) => haystack.includes(term));
      })
      .sort((a, b) => {
        if (showTrash) return b.updated_at - a.updated_at;
        return compareActiveNotes(a, b);
      });
  });

  const selectedNote = $derived(
    notes.find((n) => n.id === selectedNoteId && !n.purged) ?? null
  );

  const ringingNotes = $derived(
    notes.filter((n) => !n.deleted && !n.purged && ringingNoteIds.includes(n.id))
  );

  const shortcutHint = $derived(
    panelState.isDesktop && panelState.shortcutActive
      ? panelState.shortcutLabel
      : null
  );

  const editorSyncBadge = $derived.by(() => {
    if (vaultMeta.mode === 'none') return 'Uložené lokálne';
    if (vaultMeta.mode === 'local') return 'E2EE · Uložené lokálne';
    if (syncStatus.state === 'syncing') return 'E2EE · Synchronizujem…';
    if (syncStatus.state === 'offline') return 'E2EE · Offline (čaká na sync)';
    if (syncStatus.state === 'error') return `E2EE · ${syncStatus.message}`;
    if (dirtyCount > 0) return 'E2EE · Čaká na sync…';
    return 'E2EE · Synchronizované';
  });

  $effect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
  });

  // Key and account used to encrypt, upload and download attachment files
  $effect(() => {
    setAttachmentContext(masterKey, vaultMeta);
  });

  // Android: farba pásikov pod stavovým riadkom a navigačnou lištou podľa témy aplikácie
  $effect(() => {
    const theme = resolvedTheme;
    const bridge = (
      window as unknown as {
        CamiSystemBars?: { setColors: (top: string, bottom: string, darkIcons: boolean) => void };
      }
    ).CamiSystemBars;
    if (!bridge) return;
    requestAnimationFrame(() => {
      const css = getComputedStyle(document.documentElement);
      const top = css.getPropertyValue('--bg-surface').trim();
      const bottom = css.getPropertyValue('--bg-app').trim();
      try {
        bridge.setColors(top, bottom, theme === 'light');
      } catch {
        // natívny most nie je dostupný
      }
    });
  });

  // Android: systémové tlačidlo Späť v otvorenej poznámke vráti do zoznamu, nezavrie aplikáciu
  let editorHistoryPushed = false;
  const editorInHistory = $derived(
    Boolean((page.state as { notesEditor?: boolean }).notesEditor)
  );
  $effect(() => {
    const inHistory = editorInHistory;
    const view = compactView;
    if (panelState.isDesktop || isWide) return;
    if (editorHistoryPushed && !inHistory) {
      editorHistoryPushed = false;
      if (view === 'editor') compactView = 'list';
      return;
    }
    if (view === 'editor' && !inHistory) {
      pushState('', { notesEditor: true });
      editorHistoryPushed = true;
    } else if (view === 'list' && inHistory) {
      history.back();
    }
  });

  $effect(() => {
    document.documentElement.style.setProperty('--note-font-size', `${prefs.fontSize}px`);
  });

  $effect(() => {
    document.documentElement.dataset.collapsed =
      panelState.isDesktop && panelState.collapsed ? 'true' : 'false';
  });

  $effect(() => {
    savePrefs(prefs);
  });

  function updateVaultMeta(next: VaultMeta) {
    vaultMeta = next;
    saveVaultMeta(next);
  }

  function pickInitialNote(list: Note[]) {
    const sorted = list
      .filter((n) => !n.deleted && !n.purged)
      .sort(compareActiveNotes);
    const preferred =
      prefs.lastSelectedNoteId &&
      sorted.some((n) => n.id === prefs.lastSelectedNoteId)
        ? prefs.lastSelectedNoteId
        : sorted[0]?.id ?? null;
    selectedNoteId = preferred;
  }

  // ============================================================
  // Sync Engine Orchestration
  // ============================================================

  function scheduleSync(delayMs = 500) {
    if (vaultMeta.mode !== 'synced' || !masterKey) return;
    if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
    syncDebounceTimer = setTimeout(() => {
      void triggerSync({ silent: false });
    }, delayMs);
  }

  async function triggerSync(
    options: { forceFullPull?: boolean; silent?: boolean } = {}
  ): Promise<void> {
    if (vaultMeta.mode !== 'synced' || !masterKey || !vaultMeta.token) return;
    if (syncInFlight) {
      syncQueued = true;
      return;
    }

    syncInFlight = true;
    if (!options.silent) {
      syncStatus = { state: 'syncing', message: 'Synchronizujem…' };
    }

    try {
      const result = await runBidirectionalSync(vaultMeta, masterKey, {
        forceFullPull: options.forceFullPull
      });

      // Merge remote winners into in-memory notes without dropping concurrent edits
      if (result.updatedNotes.length > 0 || result.pushedCount > 0) {
        const byId = new Map(notes.map((n) => [n.id, n]));

        for (const remoteNote of result.updatedNotes) {
          const current = byId.get(remoteNote.id);
          if (!current || remoteNote.updated_at >= current.updated_at) {
            byId.set(remoteNote.id, remoteNote);
            // Attachments removed on another device: drop their local file copies
            if (current?.attachments?.length) {
              const keep = new Set((remoteNote.attachments ?? []).map((a) => a.blobId));
              for (const a of current.attachments) {
                if (a.blobId && !keep.has(a.blobId)) void deleteBlobLocal(a.blobId).catch(() => {});
              }
            }
          }
        }

        // Clear dirty flag in memory for pushed items that weren't modified mid-flight
        if (result.pushedCount > 0) {
          for (const [id, n] of byId.entries()) {
            if (n.dirty && n.updated_at <= result.syncedAt) {
              byId.set(id, { ...n, dirty: false });
            }
          }
        }

        notes = Array.from(byId.values());
        if (!selectedNoteId || byId.get(selectedNoteId)?.purged) {
          pickInitialNote(notes);
        }
      }

      updateVaultMeta({
        ...vaultMeta,
        lastSyncAt: result.nextLastSyncAt,
        lastSyncSuccessAt: result.syncedAt
      });

      if (result.decryptFailedCount > 0) {
        syncStatus = {
          state: 'error',
          message: `Nepodarilo sa dešifrovať ${result.decryptFailedCount} pozn.`
        };
      } else if (result.blobError) {
        syncStatus = { state: 'error', message: `Prílohy: ${result.blobError}` };
      } else {
        syncStatus = {
          state: 'synced',
          message: 'Synchronizované',
          at: result.syncedAt
        };
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.isNetworkError) {
          syncStatus = { state: 'offline', message: 'Offline – zmeny uložené lokálne' };
        } else if (err.isAuthError) {
          syncStatus = {
            state: 'error',
            message: err.message,
            authExpired: true
          };
        } else {
          syncStatus = { state: 'error', message: err.message };
        }
      } else {
        syncStatus = { state: 'error', message: 'Chyba synchronizácie' };
      }
    } finally {
      syncInFlight = false;
      if (syncQueued) {
        syncQueued = false;
        void triggerSync({ silent: true });
      }
    }
  }

  // ============================================================
  // E2EE Setup, Auth, Unlock & Lock
  // ============================================================

  async function finalizeVaultSetup(params: {
    mode: 'local' | 'synced';
    apiBaseUrl: string;
    username: string | null;
    token: string | null;
    kdfSalt: string;
    password: string;
    resetLastSync?: boolean;
  }) {
    const mkBytes = await deriveMasterKeyBytes(params.password, params.kdfSalt);
    const key = await importAesGcmKey(mkBytes);
    const verifier = await createVaultVerifier(key);
    const recoveryKey = generateRecoveryKey();
    const wrapped = await wrapMasterKeyWithRecovery(mkBytes, recoveryKey, params.kdfSalt);

    let biometricWrappedMk: string | null = null;
    if (biometricAvailable) {
      try {
        biometricWrappedMk = await wrapMasterKeyWithBiometric(mkBytes);
      } catch {
        // User skipped/cancelled biometric enrollment; password & recovery still work
        biometricWrappedMk = null;
      }
    }
    mkBytes.fill(0);

    // Migrate any Phase 1 plaintext notes into encrypted IndexedDB
    await migratePlainNotesToEncrypted(key);
    // Attachment files: encrypt with the new key (and queue them for upload)
    // (skipped when signing in again with the same password = same key)
    const sameKey =
      vaultMeta.mode !== 'none' &&
      Boolean(vaultMeta.verifierCt && vaultMeta.verifierIv) &&
      (await verifyMasterKey(key, vaultMeta.verifierCt as string, vaultMeta.verifierIv as string));
    if (!sameKey) {
      await reencryptAllBlobs(vaultMeta.mode === 'none' ? null : masterKey, key);
    }

    // If upgrading from local E2EE (different key), re-encrypt current in-memory notes with new key
    if (vaultMeta.mode === 'local' && notes.length > 0) {
      await clearEncryptedStore();
      for (const note of notes) {
        await persistNote({ ...note, dirty: true }, key);
      }
    }

    const nextMeta: VaultMeta = {
      mode: params.mode,
      apiBaseUrl: params.apiBaseUrl,
      username: params.username,
      token: params.token,
      kdfSalt: params.kdfSalt,
      verifierCt: verifier.ciphertext,
      verifierIv: verifier.iv,
      recoveryWrappedMkCt: wrapped.ciphertext,
      recoveryWrappedMkIv: wrapped.iv,
      biometricWrappedMk,
      deviceWrappedMk: null,
      lastSyncAt: params.resetLastSync ? 0 : vaultMeta.lastSyncAt,
      lastSyncSuccessAt: params.resetLastSync ? null : vaultMeta.lastSyncSuccessAt
    };

    updateVaultMeta(nextMeta);
    masterKey = key;

    const { notes: loadedNotes } = await loadDecryptedNotes(key);
    notes = loadedNotes;
    pickInitialNote(loadedNotes);

    pendingRecoveryKey = recoveryKey;
    showAccountModal = true;

    if (params.mode === 'synced') {
      void triggerSync();
    } else {
      syncStatus = { state: 'idle', message: 'Lokálny E2EE trezor' };
    }
  }

  async function handleRegister(params: {
    apiBaseUrl: string;
    username: string;
    password: string;
    inviteCode: string;
  }) {
    authBusy = true;
    authError = null;
    try {
      const kdfSalt = generateKdfSalt();
      const res = await apiRegister(params.apiBaseUrl, {
        username: params.username,
        password: params.password,
        kdf_salt: kdfSalt,
        invite_code: params.inviteCode
      });

      await finalizeVaultSetup({
        mode: 'synced',
        apiBaseUrl: params.apiBaseUrl,
        username: params.username,
        token: res.token,
        kdfSalt: res.kdf_salt,
        password: params.password,
        resetLastSync: true
      });
    } catch (err) {
      authError = err instanceof Error ? err.message : 'Registrácia zlyhala.';
    } finally {
      authBusy = false;
    }
  }

  async function handleLogin(params: {
    apiBaseUrl: string;
    username: string;
    password: string;
  }) {
    authBusy = true;
    authError = null;
    try {
      const res = await apiLogin(params.apiBaseUrl, {
        username: params.username,
        password: params.password
      });

      await finalizeVaultSetup({
        mode: 'synced',
        apiBaseUrl: params.apiBaseUrl,
        username: params.username,
        token: res.token,
        kdfSalt: res.kdf_salt,
        password: params.password,
        resetLastSync: true
      });
    } catch (err) {
      authError = err instanceof Error ? err.message : 'Prihlásenie zlyhalo.';
    } finally {
      authBusy = false;
    }
  }

  async function handleEnableLocalE2ee(password: string) {
    authBusy = true;
    authError = null;
    try {
      const kdfSalt = generateKdfSalt();
      await finalizeVaultSetup({
        mode: 'local',
        apiBaseUrl: vaultMeta.apiBaseUrl,
        username: null,
        token: null,
        kdfSalt,
        password
      });
    } catch (err) {
      authError = err instanceof Error ? err.message : 'Nepodarilo sa zapnúť šifrovanie.';
    } finally {
      authBusy = false;
    }
  }

  async function handleRefreshSession(password: string) {
    if (!vaultMeta.username) return;
    authBusy = true;
    authError = null;
    try {
      const res = await apiLogin(vaultMeta.apiBaseUrl, {
        username: vaultMeta.username,
        password
      });
      updateVaultMeta({ ...vaultMeta, token: res.token });
      await triggerSync();
    } catch (err) {
      authError = err instanceof Error ? err.message : 'Prihlásenie zlyhalo.';
    } finally {
      authBusy = false;
    }
  }

  async function handleUnlockPassword(
    password: string,
    enrollBiometric = false,
    rememberDevice = false
  ) {
    if (!vaultMeta.kdfSalt || !vaultMeta.verifierCt || !vaultMeta.verifierIv) {
      unlockError = 'Metadáta trezoru sú poškodené.';
      return;
    }
    authBusy = true;
    unlockError = null;
    try {
      const mkBytes = await deriveMasterKeyBytes(password, vaultMeta.kdfSalt);
      const key = await importAesGcmKey(mkBytes);

      const ok = await verifyMasterKey(key, vaultMeta.verifierCt, vaultMeta.verifierIv);
      if (!ok) {
        mkBytes.fill(0);
        unlockError = 'Nesprávne heslo.';
        return;
      }

      if (enrollBiometric && biometricAvailable) {
        try {
          const blob = await wrapMasterKeyWithBiometric(mkBytes);
          updateVaultMeta({ ...vaultMeta, biometricWrappedMk: blob });
        } catch {
          // User cancelled biometric enrollment; continue with unlocked vault
        }
      }

      let deviceWrappedMk: string | null = null;
      if (rememberDevice) {
        try {
          deviceWrappedMk = await wrapMasterKeyWithDevice(mkBytes);
        } catch (err) {
          console.error('Automatic unlock could not be enabled:', err);
        }
      }
      updateVaultMeta({ ...vaultMeta, deviceWrappedMk });
      mkBytes.fill(0);

      masterKey = key;
      const { notes: loadedNotes } = await loadDecryptedNotes(key);
      notes = loadedNotes;
      pickInitialNote(loadedNotes);

      if (vaultMeta.mode === 'synced') {
        void triggerSync({ forceFullPull: true, silent: false });
      }
    } catch {
      unlockError = 'Nepodarilo sa odomknúť trezor.';
    } finally {
      authBusy = false;
    }
  }

  /** Silent unlock at app start using the DPAPI-protected key; falls back to the password screen. */
  async function handleUnlockDevice() {
    if (!vaultMeta.deviceWrappedMk || !vaultMeta.verifierCt || !vaultMeta.verifierIv) return;
    try {
      const key = await unwrapMasterKeyWithDevice(vaultMeta.deviceWrappedMk);
      if (!(await verifyMasterKey(key, vaultMeta.verifierCt, vaultMeta.verifierIv))) {
        updateVaultMeta({ ...vaultMeta, deviceWrappedMk: null });
        return;
      }
      const { notes: loadedNotes } = await loadDecryptedNotes(key);
      masterKey = key;
      notes = loadedNotes;
      pickInitialNote(loadedNotes);

      if (vaultMeta.mode === 'synced') {
        void triggerSync({ forceFullPull: true, silent: false });
      }
    } catch (err) {
      console.error('Automatic unlock failed:', err);
    }
  }

  async function handleUnlockBiometric() {
    if (!vaultMeta.biometricWrappedMk || !vaultMeta.verifierCt || !vaultMeta.verifierIv) {
      return;
    }
    authBusy = true;
    unlockError = null;
    try {
      const key = await unwrapMasterKeyWithBiometric(vaultMeta.biometricWrappedMk);
      const ok = await verifyMasterKey(key, vaultMeta.verifierCt, vaultMeta.verifierIv);
      if (!ok) {
        unlockError = 'Biometrický kľúč už nie je platný. Odomkni trezor heslom.';
        updateVaultMeta({ ...vaultMeta, biometricWrappedMk: null });
        return;
      }

      masterKey = key;
      const { notes: loadedNotes } = await loadDecryptedNotes(key);
      notes = loadedNotes;
      pickInitialNote(loadedNotes);

      if (vaultMeta.mode === 'synced') {
        void triggerSync({ forceFullPull: true, silent: false });
      }
    } catch (err) {
      if (isBiometricCancelError(err)) {
        unlockError = null;
      } else {
        const msg = formatBiometricError(err, 'unlock');
        unlockError = msg;
        if (msg.includes('zmenili sa odtlačky')) {
          updateVaultMeta({ ...vaultMeta, biometricWrappedMk: null });
        }
      }
    } finally {
      authBusy = false;
    }
  }

  async function handleEnableBiometric(password: string): Promise<boolean> {
    if (!vaultMeta.kdfSalt || !vaultMeta.verifierCt || !vaultMeta.verifierIv) {
      authError = 'Metadáta trezoru sú poškodené.';
      return false;
    }
    authBusy = true;
    authError = null;
    try {
      const mkBytes = await deriveMasterKeyBytes(password, vaultMeta.kdfSalt);
      const key = await importAesGcmKey(mkBytes);
      const ok = await verifyMasterKey(key, vaultMeta.verifierCt, vaultMeta.verifierIv);
      if (!ok) {
        mkBytes.fill(0);
        authError = 'Nesprávne heslo.';
        return false;
      }
      try {
        const blob = await wrapMasterKeyWithBiometric(mkBytes);
        updateVaultMeta({ ...vaultMeta, biometricWrappedMk: blob });
        return true;
      } catch (err) {
        if (!isBiometricCancelError(err)) {
          authError = formatBiometricError(err, 'enroll');
        }
        return false;
      } finally {
        mkBytes.fill(0);
      }
    } catch (err) {
      authError = formatBiometricError(err, 'enroll');
      return false;
    } finally {
      authBusy = false;
    }
  }

  function handleDisableBiometric() {
    updateVaultMeta({ ...vaultMeta, biometricWrappedMk: null });
  }

  async function handleUnlockRecovery(recoveryKeyInput: string) {
    if (
      !vaultMeta.kdfSalt ||
      !vaultMeta.verifierCt ||
      !vaultMeta.verifierIv ||
      !vaultMeta.recoveryWrappedMkCt ||
      !vaultMeta.recoveryWrappedMkIv
    ) {
      unlockError = 'Záložný kľúč nie je pre tento trezor dostupný.';
      return;
    }
    authBusy = true;
    unlockError = null;
    try {
      const key = await unwrapMasterKeyWithRecovery(
        vaultMeta.recoveryWrappedMkCt,
        vaultMeta.recoveryWrappedMkIv,
        recoveryKeyInput,
        vaultMeta.kdfSalt
      );
      const ok = await verifyMasterKey(key, vaultMeta.verifierCt, vaultMeta.verifierIv);
      if (!ok) {
        unlockError = 'Neplatný záložný kľúč.';
        return;
      }

      masterKey = key;
      const { notes: loadedNotes } = await loadDecryptedNotes(key);
      notes = loadedNotes;
      pickInitialNote(loadedNotes);

      if (vaultMeta.mode === 'synced') {
        void triggerSync({ forceFullPull: true, silent: false });
      }
    } catch {
      unlockError = 'Neplatný záložný kľúč.';
    } finally {
      authBusy = false;
    }
  }

  async function handleLockVault() {
    if (vaultMeta.mode === 'none') return;
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (pendingSaveNote && masterKey) {
      await persistNote({ ...pendingSaveNote, tags: [...pendingSaveNote.tags] }, masterKey);
      pendingSaveNote = null;
    }
    if (syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = null;
    }
    // An explicit lock must require the password again, also after a restart
    updateVaultMeta({ ...vaultMeta, deviceWrappedMk: null });
    masterKey = null;
    clearAttachmentUrlCache();
    notes = [];
    selectedNoteId = null;
    searchQuery = '';
    showAccountModal = false;
    unlockError = null;
  }

  async function handleResetOrLogout() {
    await handleLockVault();
    await clearEncryptedStore();
    await clearPlainNotesStore();
    await clearBlobStore();
    clearAttachmentUrlCache();
    vaultMeta = clearVaultMeta();
    syncStatus = { state: 'idle', message: 'Lokálny režim' };
    const seeded = await seedWelcomeNoteIfEmpty();
    notes = seeded;
    pickInitialNote(seeded);
    compactView = 'list';
  }

  // ============================================================
  // Note Persistence & Editing
  // ============================================================

  function scheduleSave(note: Note) {
    saveStatus = 'saving';
    if (saveTimer) clearTimeout(saveTimer);
    const snapshot = { ...note, tags: [...note.tags] };
    pendingSaveNote = snapshot;
    const keySnapshot = masterKey;
    saveTimer = setTimeout(async () => {
      pendingSaveNote = null;
      await persistNote(snapshot, keySnapshot);
      saveStatus = 'saved';
      scheduleSync();
    }, 280);
  }

  async function saveImmediately(note: Note) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    pendingSaveNote = null;
    saveStatus = 'saving';
    await persistNote({ ...note, tags: [...note.tags] }, masterKey);
    saveStatus = 'saved';
    scheduleSync(250);
  }

  function nextTopSortOrder(): number | undefined {
    const orders = activeNotes
      .filter((n) => !n.pinned && typeof n.sortOrder === 'number')
      .map((n) => n.sortOrder as number);
    if (orders.length === 0) return undefined;
    return Math.min(...orders) - 1000;
  }

  async function handleNewNote(): Promise<Note> {
    showTrash = false;
    const created = createEmptyNote({
      tags: selectedTag ? [selectedTag] : [],
      sortOrder: nextTopSortOrder()
    });
    notes = [created, ...notes];
    selectedNoteId = created.id;
    prefs = { ...prefs, lastSelectedNoteId: created.id, editorMode: 'write' };
    compactView = 'editor';
    await saveImmediately(created);
    return created;
  }

  async function processPendingAndroidActions() {
    if (androidActionBusy || loading || isLocked || !panelStateReady || panelState.isDesktop) {
      return;
    }
    androidActionBusy = true;
    try {
      const actions = await takePendingAndroidActions();
      if (actions.length === 0) return;

      for (const action of actions) {
        if (action.kind === 'new_note') {
          await handleNewNote();
        } else if (action.kind === 'new_voice_note') {
          const created = await handleNewNote();
          autoRecordNoteId = created.id;
        } else if (action.kind === 'share') {
          const sharedAttachments: NoteAttachment[] = [];
          for (const img of action.images ?? []) {
            if (!img || typeof img.dataUrl !== 'string' || img.dataUrl.length === 0) continue;
            try {
              sharedAttachments.push(
                await attachmentFromDataUrl(
                  img.dataUrl,
                  img.name || 'fotka.jpg',
                  img.mimeType || 'image/jpeg'
                )
              );
            } catch (err) {
              console.warn('Shared image could not be stored:', err);
            }
          }
          const title = (action.title ?? '').trim();
          const content = (action.text ?? '').trim();
          if (!title && !content && sharedAttachments.length === 0) continue;

          showTrash = false;
          selectedTag = null;
          const created = createEmptyNote({
            title,
            content,
            attachments: sharedAttachments,
            sortOrder: nextTopSortOrder()
          });
          notes = [created, ...notes];
          selectedNoteId = created.id;
          prefs = { ...prefs, lastSelectedNoteId: created.id, editorMode: 'write' };
          compactView = 'editor';
          await saveImmediately(created);
        }
      }
    } finally {
      androidActionBusy = false;
    }
  }

  function clearAndroidActionTimers() {
    for (const t of androidCheckTimers) clearTimeout(t);
    androidCheckTimers = [];
  }

  function scheduleAndroidActionChecks() {
    if (!panelStateReady || panelState.isDesktop || loading || isLocked) return;
    clearAndroidActionTimers();
    void processPendingAndroidActions();
    androidCheckTimers = [
      setTimeout(() => void processPendingAndroidActions(), 450),
      setTimeout(() => void processPendingAndroidActions(), 1400)
    ];
  }

  $effect(() => {
    if (panelStateReady && !loading && !isLocked && !panelState.isDesktop) {
      scheduleAndroidActionChecks();
    }
  });

  async function handleReorderNote(
    draggedId: string,
    targetId: string,
    position: 'before' | 'after'
  ) {
    if (!draggedId || !targetId || draggedId === targetId) return;
    const ordered = [...sortedActiveNotes];
    const dragIdx = ordered.findIndex((n) => n.id === draggedId);
    const targetIdx = ordered.findIndex((n) => n.id === targetId);
    if (dragIdx < 0 || targetIdx < 0) return;

    const targetPinned = ordered[targetIdx].pinned;
    const [dragged] = ordered.splice(dragIdx, 1);
    const newTargetIdx = ordered.findIndex((n) => n.id === targetId);
    if (newTargetIdx < 0) return;

    const insertIdx = position === 'before' ? newTargetIdx : newTargetIdx + 1;
    ordered.splice(insertIdx, 0, { ...dragged, pinned: targetPinned });

    const group = ordered.filter((n) => n.pinned === targetPinned);
    const groupIdx = group.findIndex((n) => n.id === draggedId);
    const prev = groupIdx > 0 ? group[groupIdx - 1] : null;
    const next = groupIdx < group.length - 1 ? group[groupIdx + 1] : null;

    const allHaveOrder = group.every((n) => n.id === draggedId || typeof n.sortOrder === 'number');
    let fastOrder: number | null = null;

    if (allHaveOrder) {
      if (prev && next) {
        const diff = (next.sortOrder as number) - (prev.sortOrder as number);
        if (diff > 0.01) {
          fastOrder = (prev.sortOrder as number) + diff / 2;
        }
      } else if (prev && !next) {
        fastOrder = (prev.sortOrder as number) + 1000;
      } else if (!prev && next) {
        fastOrder = (next.sortOrder as number) - 1000;
      } else {
        fastOrder = 1000;
      }
    }

    const now = Date.now();

    if (fastOrder !== null) {
      const updated: Note = {
        ...dragged,
        pinned: targetPinned,
        sortOrder: fastOrder,
        updated_at: Math.max(now, dragged.updated_at + 1),
        dirty: true
      };
      notes = notes.map((n) => (n.id === draggedId ? updated : n));
      await saveImmediately(updated);
      return;
    }

    const updates = new Map<string, Note>();
    group.forEach((item, idx) => {
      const desiredOrder = (idx + 1) * 1000;
      const orig = notes.find((n) => n.id === item.id);
      if (!orig) return;
      if (orig.sortOrder !== desiredOrder || orig.pinned !== targetPinned) {
        updates.set(orig.id, {
          ...orig,
          pinned: targetPinned,
          sortOrder: desiredOrder,
          updated_at: Math.max(now, orig.updated_at + 1),
          dirty: true
        });
      }
    });

    if (updates.size === 0) return;
    notes = notes.map((n) => updates.get(n.id) ?? n);
    saveStatus = 'saving';
    for (const u of updates.values()) {
      await persistNote({ ...u, tags: [...u.tags] }, masterKey);
    }
    saveStatus = 'saved';
    scheduleSync(200);
  }

  function handleSelectNote(id: string) {
    selectedNoteId = id;
    prefs = { ...prefs, lastSelectedNoteId: id };
    compactView = 'editor';
  }

  function updateSelectedNote(patch: Partial<Note>, immediate = false) {
    if (!selectedNoteId) return;
    const idx = notes.findIndex((n) => n.id === selectedNoteId);
    if (idx < 0) return;
    const updated: Note = {
      ...notes[idx],
      ...patch,
      updated_at: Date.now(),
      dirty: true
    };
    notes = notes.map((n, i) => (i === idx ? updated : n));
    if (immediate) {
      void saveImmediately(updated);
    } else {
      scheduleSave(updated);
    }
  }

  async function handleDismissReminder(id: string) {
    const target = notes.find((n) => n.id === id);
    if (!target) return;
    chimeMeta.delete(id);
    ringingNoteIds = ringingNoteIds.filter((x) => x !== id);
    if (ringingNoteIds.length === 0) {
      void requestUserAttention(false);
    }
    const updated: Note = {
      ...target,
      reminder_at: null,
      updated_at: Date.now(),
      dirty: true
    };
    notes = notes.map((n) => (n.id === id ? updated : n));
    await saveImmediately(updated);
  }

  async function handleSnoozeReminder(id: string, minutes = 10) {
    const target = notes.find((n) => n.id === id);
    if (!target) return;
    chimeMeta.delete(id);
    ringingNoteIds = ringingNoteIds.filter((x) => x !== id);
    if (ringingNoteIds.length === 0) {
      void requestUserAttention(false);
    }
    const updated: Note = {
      ...target,
      reminder_at: Date.now() + minutes * 60_000,
      updated_at: Date.now(),
      dirty: true
    };
    notes = notes.map((n) => (n.id === id ? updated : n));
    await saveImmediately(updated);
  }

  async function handleTogglePin(id: string) {
    const target = notes.find((n) => n.id === id);
    if (!target || target.deleted) return;
    const updated: Note = {
      ...target,
      pinned: !target.pinned,
      updated_at: Math.max(Date.now(), target.updated_at + 1),
      dirty: true
    };
    notes = notes.map((n) => (n.id === id ? updated : n));
    await saveImmediately(updated);
  }

  async function handleSoftDelete(id: string) {
    const target = notes.find((n) => n.id === id);
    if (!target || target.purged) return;
    const updated: Note = {
      ...target,
      deleted: true,
      pinned: false,
      updated_at: Math.max(Date.now(), target.updated_at + 1),
      dirty: true
    };
    notes = notes.map((n) => (n.id === id ? updated : n));
    await saveImmediately(updated);

    if (selectedNoteId === id) {
      const nextNote = notes.find((n) => !n.deleted && !n.purged && n.id !== id) ?? null;
      selectedNoteId = nextNote?.id ?? null;
      if (!isWide) compactView = 'list';
    }

    if (toastTimer) clearTimeout(toastTimer);
    undoToast = { noteId: id, title: target.title.trim() || 'Bez názvu' };
    toastTimer = setTimeout(() => {
      undoToast = null;
    }, 5000);
  }

  async function handleRestoreNote(id: string) {
    const target = notes.find((n) => n.id === id);
    if (!target || target.purged) return;
    const updated: Note = {
      ...target,
      deleted: false,
      updated_at: Math.max(Date.now(), target.updated_at + 1),
      dirty: true
    };
    notes = notes.map((n) => (n.id === id ? updated : n));
    await saveImmediately(updated);
    if (undoToast?.noteId === id) {
      undoToast = null;
    }
    if (showTrash && notes.every((n) => !n.deleted || n.purged)) {
      showTrash = false;
    }
  }

  async function handlePermanentDelete(id: string) {
    const target = notes.find((n) => n.id === id);
    if (!target) return;
    void discardAttachmentFiles(target.attachments ?? []);

    if (vaultMeta.mode === 'synced' && masterKey) {
      // Wipe all content & attachments and push a tiny encrypted tombstone so server & other devices purge it too
      const tombstone: Note = {
        ...target,
        title: '',
        content: '',
        tags: [],
        pinned: false,
        secret: false,
        color: 'default',
        attachments: [],
        reminder_at: null,
        deleted: true,
        purged: true,
        updated_at: Math.max(Date.now(), target.updated_at + 1),
        dirty: true
      };
      notes = notes.map((n) => (n.id === id ? tombstone : n));
      await saveImmediately(tombstone);
    } else {
      notes = notes.filter((n) => n.id !== id);
      await removeNotePermanently(id, vaultMeta.mode !== 'none');
    }

    if (selectedNoteId === id) {
      selectedNoteId = filteredNotes[0]?.id ?? null;
      if (!isWide) compactView = 'list';
    }
    if (showTrash && notes.every((n) => !n.deleted || n.purged)) {
      showTrash = false;
    }
  }

  async function handleEmptyTrash() {
    const toPurge = trashedNotes;
    if (toPurge.length === 0) return;
    void discardAttachmentFiles(toPurge.flatMap((n) => n.attachments ?? []));

    if (vaultMeta.mode === 'synced' && masterKey) {
      const now = Date.now();
      const purgeById = new Map<string, Note>();
      for (const target of toPurge) {
        purgeById.set(target.id, {
          ...target,
          title: '',
          content: '',
          tags: [],
          pinned: false,
          secret: false,
          color: 'default',
          attachments: [],
          reminder_at: null,
          deleted: true,
          purged: true,
          updated_at: Math.max(now, target.updated_at + 1),
          dirty: true
        });
      }
      notes = notes.map((n) => purgeById.get(n.id) ?? n);
      for (const tombstone of purgeById.values()) {
        await persistNote(tombstone, masterKey);
      }
      scheduleSync(100);
    } else {
      const purgeIds = new Set(toPurge.map((n) => n.id));
      notes = notes.filter((n) => !purgeIds.has(n.id));
      for (const id of purgeIds) {
        await removeNotePermanently(id, vaultMeta.mode !== 'none');
      }
    }

    if (selectedNoteId && !notes.some((n) => n.id === selectedNoteId && !n.purged)) {
      selectedNoteId = null;
      if (!isWide) compactView = 'list';
    }
    showTrash = false;
  }

  function handleToggleTheme() {
    const order: ThemeMode[] = ['system', 'dark', 'light'];
    const next = order[(order.indexOf(prefs.theme) + 1) % order.length];
    prefs = { ...prefs, theme: next };
  }

  function handleChangeFontSize(next: number) {
    prefs = { ...prefs, fontSize: clampFontSize(next) };
  }

  async function handleToggleEdge() {
    const nextEdge: DockEdge = panelState.edge === 'right' ? 'left' : 'right';
    prefs = { ...prefs, edge: nextEdge };
    const updated = await dockWindow(nextEdge);
    if (updated) panelState = updated;
  }

  async function handleToggleAutostart(enabled: boolean) {
    try {
      autostartEnabled = await setAutostart(enabled);
      prefs = { ...prefs, autostart: autostartEnabled };
    } catch (err) {
      authError = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleCheckForUpdate(silent = false) {
    if (updateChecking || updateInstalling) return;
    if (silent && !navigator.onLine) return;
    updateChecking = true;
    if (!silent) {
      updateError = null;
    }
    try {
      const result = await checkForUpdate();
      const isNewerNotice =
        result.updateAvailable &&
        (!updateInfo || updateInfo.latestVersion !== result.latestVersion);
      updateInfo = result;
      if (!silent || isNewerNotice) {
        updateDismissed = false;
      }
      updateError = null;
    } catch (err) {
      if (!silent) {
        updateError =
          err instanceof Error ? err.message : String(err || 'Nepodarilo sa skontrolovať aktualizácie.');
      }
    } finally {
      updateChecking = false;
    }
  }

  async function handleInstallUpdate() {
    if (!updateInfo?.updateAvailable || updateInstalling) return;
    updateInstalling = true;
    updateProgress = updateInfo.platform === 'windows' ? 0 : null;
    updateError = null;
    try {
      await applyUpdate(updateInfo);
    } catch (err) {
      updateError =
        err instanceof Error ? err.message : String(err || 'Aktualizácia zlyhala.');
    } finally {
      updateInstalling = false;
      updateProgress = null;
    }
  }

  async function handleToggleAlwaysOnTop() {
    const next = !panelState.alwaysOnTop;
    prefs = { ...prefs, alwaysOnTop: next };
    const updated = await setAlwaysOnTop(next);
    if (updated) panelState = updated;
  }

  function estimateTabStripHeight(): number {
    if (isLocked) return 140;
    const count = Math.min(sortedActiveNotes.length, 8);
    if (count === 0) return 170;
    return Math.min(820, count * 98 + 56);
  }

  async function handleCollapseToTabs() {
    const updated = await setPanelCollapsed(true, estimateTabStripHeight());
    if (updated) panelState = updated;
  }

  async function handleExpandFromTabs(options?: { noteId?: string; newNote?: boolean }) {
    const updated = await setPanelCollapsed(false);
    if (updated) panelState = updated;

    if (isLocked) return;

    if (options?.newNote) {
      await handleNewNote();
      return;
    }

    showTrash = false;
    selectedTag = null;

    if (options?.noteId) {
      selectedNoteId = options.noteId;
      prefs = { ...prefs, lastSelectedNoteId: options.noteId };
      compactView = 'editor';
    } else if (!isWide) {
      compactView = 'list';
    }
  }

  function handleContextMenu(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    // Keep copy/paste context menu only inside editable fields and selectable note preview
    if (
      target.closest('input, textarea, .wysiwyg-editor, .markdown-body')
    ) {
      return;
    }
    e.preventDefault();
  }

  function handleGlobalKeydown(e: KeyboardEvent) {
    if (isLocked) return;

    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === 'n') {
        e.preventDefault();
        void handleNewNote();
      } else if (key === 'k') {
        e.preventDefault();
        if (!isWide && compactView === 'editor') {
          compactView = 'list';
        }
        queueMicrotask(() => searchInputEl?.focus());
      } else if (key === 'l' && vaultMeta.mode !== 'none') {
        e.preventDefault();
        void handleLockVault();
      } else if (key === 'p' && selectedNote) {
        e.preventDefault();
        window.print();
      }
    } else if (e.key === 'Escape') {
      if (showAccountModal && !pendingRecoveryKey) {
        showAccountModal = false;
      } else if (!isWide && compactView === 'editor') {
        compactView = 'list';
      } else if (searchQuery) {
        searchQuery = '';
      }
    }
  }

  onMount(() => {
    viewportWidth = window.innerWidth;
    const onResize = () => {
      viewportWidth = window.innerWidth;
    };
    window.addEventListener('resize', onResize);

    // Pevné obaly (html, body, shell, workspace, editor) sa nesmú posunúť.
    // Android WebView ich pri písaní posunie hore, aby bol kurzor nad klávesnicou,
    // a horné riadky poznámky potom ostanú schované pod stavovým riadkom.
    const lockedScrollSelector =
      'html, body, .app-shell, .workspace, .sidebar-slot, .editor-slot, .editor-pane, .editor-body';
    const onLockedScroll = (e: Event) => {
      const target =
        e.target === document ? document.scrollingElement : (e.target as Element | null);
      if (!(target instanceof Element) || !target.matches(lockedScrollSelector)) return;
      if (target.scrollTop !== 0) target.scrollTop = 0;
      if (target.scrollLeft !== 0) target.scrollLeft = 0;
    };
    document.addEventListener('scroll', onLockedScroll, true);

    const onOnline = () => {
      if (vaultMeta.mode === 'synced' && masterKey) {
        void triggerSync({ silent: true });
      }
    };
    window.addEventListener('online', onOnline);

    const onWindowFocus = () => {
      scheduleAndroidActionChecks();
      if (vaultMeta.mode === 'synced' && masterKey && navigator.onLine) {
        void triggerSync({ forceFullPull: true, silent: true });
      }
    };
    window.addEventListener('focus', onWindowFocus);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        scheduleAndroidActionChecks();
      }
      // Rozpísaný text uložiť hneď pri odchode z aplikácie (v každom režime),
      // aby sa nestratil, keď Android aplikáciu v pozadí ukončí.
      const isSynced = vaultMeta.mode === 'synced' && masterKey !== null;
      if (document.visibilityState === 'hidden' && pendingSaveNote && !isLocked) {
        const toFlush = pendingSaveNote;
        pendingSaveNote = null;
        if (saveTimer) {
          clearTimeout(saveTimer);
          saveTimer = null;
        }
        void persistNote({ ...toFlush, tags: [...toFlush.tags] }, masterKey).then(() => {
          saveStatus = 'saved';
          if (isSynced) void triggerSync({ silent: true });
        });
        return;
      }
      if (!isSynced) return;
      if (document.visibilityState === 'hidden') {
        if (dirtyCount > 0 && navigator.onLine) {
          void triggerSync({ silent: true });
        }
      } else if (document.visibilityState === 'visible' && navigator.onLine) {
        void triggerSync({ forceFullPull: true, silent: true });
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Fast silent background sync every 5s while app is open & unlocked
    const syncInterval = setInterval(() => {
      if (
        vaultMeta.mode === 'synced' &&
        masterKey &&
        document.visibilityState === 'visible' &&
        navigator.onLine
      ) {
        void triggerSync({ silent: true });
      }
    }, 5_000);

    // 1-second lightweight reminder checker (blinking + gentle chime + Windows taskbar attention)
    const reminderInterval = setInterval(() => {
      if (isLocked) return;
      const now = Date.now();
      const dueIds: string[] = [];

      for (const note of notes) {
        if (!note.deleted && typeof note.reminder_at === 'number' && note.reminder_at <= now) {
          dueIds.push(note.id);
        }
      }

      const prevSet = new Set(ringingNoteIds);
      const changed =
        dueIds.length !== ringingNoteIds.length ||
        dueIds.some((id) => !prevSet.has(id));

      if (changed) {
        ringingNoteIds = dueIds;
        if (dueIds.length > 0) {
          void requestUserAttention(true);
        } else {
          void requestUserAttention(false);
        }
      }

      let shouldChime = false;
      for (const id of dueIds) {
        const meta = chimeMeta.get(id);
        if (!meta) {
          chimeMeta.set(id, { count: 1, lastAt: now });
          shouldChime = true;
        } else if (meta.count < 3 && now - meta.lastAt >= 20_000) {
          chimeMeta.set(id, { count: meta.count + 1, lastAt: now });
          shouldChime = true;
        }
      }

      // Clean up stale chime counters
      for (const id of Array.from(chimeMeta.keys())) {
        if (!dueIds.includes(id)) {
          chimeMeta.delete(id);
        }
      }

      if (shouldChime) {
        playReminderChime();
      }
    }, 1_000);

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    systemPrefersDark = mediaQuery.matches;
    const onMediaChange = (e: MediaQueryListEvent) => {
      systemPrefersDark = e.matches;
    };
    mediaQuery.addEventListener('change', onMediaChange);

    let unlistenState: (() => void) | null = null;
    let unlistenShown: (() => void) | null = null;
    let unlistenUpdateProgress: (() => void) | null = null;

    const initialUpdateTimer = setTimeout(() => {
      void handleCheckForUpdate(true);
    }, 4_000);

    const periodicUpdateInterval = setInterval(() => {
      if (navigator.onLine) {
        void handleCheckForUpdate(true);
      }
    }, 6 * 60 * 60 * 1000);

    (async () => {
      if (vaultMeta.mode === 'none') {
        const loaded = await seedWelcomeNoteIfEmpty();
        notes = loaded;
        pickInitialNote(loaded);
      } else {
        await handleUnlockDevice();
      }
      loading = false;

      const [state, auto, version] = await Promise.all([
        getPanelState().catch(() => panelState),
        getAutostart().catch(() => false),
        getAppVersion().catch(() => '')
      ]);
      panelState = state;
      panelStateReady = true;
      autostartEnabled = auto;
      appVersion = version;

      const bio = await checkBiometricAvailability(state.isDesktop);
      biometricAvailable = bio.available;
      biometricLabel = bio.label;

      if (bio.available && vaultMeta.mode !== 'none' && vaultMeta.biometricWrappedMk) {
        void handleUnlockBiometric();
      }

      if (state.isDesktop) {
        // Installer updates delete the registry entry, so restore it unless the user turned it off.
        // Rewriting it also refreshes the exe path.
        if (!import.meta.env.DEV && prefs.autostart !== false) {
          await handleToggleAutostart(true);
        }
        if (state.collapsed && !isLocked) {
          await handleCollapseToTabs();
        }
        if (prefs.edge !== state.edge) {
          const docked = await dockWindow(prefs.edge);
          if (docked) panelState = docked;
        }
        if (prefs.alwaysOnTop !== state.alwaysOnTop) {
          const pinned = await setAlwaysOnTop(prefs.alwaysOnTop);
          if (pinned) panelState = pinned;
        }
      }

      unlistenState = await listenPanelState((next) => {
        panelState = next;
        prefs = { ...prefs, edge: next.edge, alwaysOnTop: next.alwaysOnTop };
      });

      unlistenShown = await listenPanelShown(() => {
        if (!isLocked && compactView === 'list' && searchInputEl) {
          searchInputEl.focus();
        }
        if (vaultMeta.mode === 'synced' && masterKey && navigator.onLine) {
          void triggerSync({ forceFullPull: true, silent: false });
        }
      });

      unlistenUpdateProgress = await listenUpdateProgress((progress) => {
        updateProgress = progress.percent;
      });
    })();

    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('scroll', onLockedScroll, true);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', onWindowFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      clearInterval(syncInterval);
      clearInterval(reminderInterval);
      clearTimeout(initialUpdateTimer);
      clearInterval(periodicUpdateInterval);
      mediaQuery.removeEventListener('change', onMediaChange);
      if (unlistenState) unlistenState();
      if (unlistenShown) unlistenShown();
      if (unlistenUpdateProgress) unlistenUpdateProgress();
      if (saveTimer) clearTimeout(saveTimer);
      if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
      if (toastTimer) clearTimeout(toastTimer);
      clearAndroidActionTimers();
    };
  });
  /**
   * Files dropped outside the note editor must not make the webview navigate
   * to (open) the file. The editor handles its own drops and calls
   * preventDefault first, so only stray drops reach this.
   */
  function blockStrayFileDrop(e: DragEvent) {
    if (e.defaultPrevented) return;
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'none';
  }
</script>

<svelte:window
  onkeydown={handleGlobalKeydown}
  oncontextmenu={handleContextMenu}
  ondragover={blockStrayFileDrop}
  ondrop={blockStrayFileDrop}
/>

{#if panelState.isDesktop && panelState.collapsed}
  <PeekingTabs
    edge={panelState.edge}
    locked={isLocked}
    notes={sortedActiveNotes}
    ringingIds={ringingNoteIds}
    onOpenAll={() => void handleExpandFromTabs()}
    onOpenNote={(noteId) => void handleExpandFromTabs({ noteId })}
    onNewNote={() => void handleExpandFromTabs({ newNote: true })}
  />
{:else}
<div class="app-shell" class:mobile={!panelState.isDesktop}>
  <TopBar
    showBack={!isWide && compactView === 'editor'}
    locked={isLocked}
    isDesktop={panelState.isDesktop}
    edge={panelState.edge}
    alwaysOnTop={panelState.alwaysOnTop}
    theme={prefs.theme}
    {resolvedTheme}
    fontSize={prefs.fontSize}
    noteCount={activeNotes.length}
    vaultMode={vaultMeta.mode}
    {syncStatus}
    {dirtyCount}
    onBack={() => (compactView = 'list')}
    onNewNote={handleNewNote}
    onOpenAccount={() => {
      authError = null;
      showAccountModal = true;
    }}
    onSyncNow={() => void triggerSync({ forceFullPull: true, silent: false })}
    onLock={() => void handleLockVault()}
    onToggleTheme={handleToggleTheme}
    onChangeFontSize={handleChangeFontSize}
    onToggleEdge={handleToggleEdge}
    onToggleAlwaysOnTop={handleToggleAlwaysOnTop}
    onCollapse={() => void handleCollapseToTabs()}
    onHide={() => void hideWindow()}
  />

  {#if updateInfo?.updateAvailable && !updateDismissed}
    <div class="update-banner" role="status">
      <span class="update-banner-text">
        {#if updateInstalling}
          Sťahujem v{updateInfo.latestVersion}{updateProgress !== null ? ` (${updateProgress} %)` : '…'}
        {:else}
          Nová verzia <strong>v{updateInfo.latestVersion}</strong>
        {/if}
      </span>
      <div class="update-banner-actions">
        <button
          type="button"
          class="update-banner-btn"
          disabled={updateInstalling}
          onclick={() => void handleInstallUpdate()}
        >
          {#if updateInstalling}
            Sťahujem…
          {:else if updateInfo.platform === 'windows'}
            Aktualizovať
          {:else}
            Stiahnuť .apk
          {/if}
        </button>
        {#if !updateInstalling}
          <button
            type="button"
            class="update-banner-close"
            onclick={() => (updateDismissed = true)}
            title="Skryť"
            aria-label="Skryť upozornenie o aktualizácii"
          >
            ×
          </button>
        {/if}
      </div>
    </div>
  {/if}

  {#if !isLocked && ringingNotes.length > 0}
    <div class="reminder-alert-stack" role="alert">
      {#each ringingNotes as remNote (remNote.id)}
        <div class="reminder-alert-banner">
          <button
            type="button"
            class="rem-alert-title"
            onclick={() => handleSelectNote(remNote.id)}
          >
            <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" style="vertical-align: -2px; margin-right: 5px;" aria-hidden="true">
              <path d="M12 2a2 2 0 0 0-2 2v.29A6.99 6.99 0 0 0 5 11v4.29l-1.71 1.7A1 1 0 0 0 4 19h16a1 1 0 0 0 .71-1.71L19 15.29V11a6.99 6.99 0 0 0-5-6.71V4a2 2 0 0 0-2-2Zm-2.5 18a2.5 2.5 0 0 0 5 0h-5Z" />
            </svg>{remNote.title.trim() || 'Pripomienka'}
          </button>
          <div class="rem-alert-actions">
            <button
              type="button"
              class="rem-alert-btn"
              onclick={() => void handleSnoozeReminder(remNote.id, 10)}
            >
              +10 min
            </button>
            <button
              type="button"
              class="rem-alert-btn done"
              onclick={() => void handleDismissReminder(remNote.id)}
            >
              Hotovo
            </button>
          </div>
        </div>
      {/each}
    </div>
  {/if}

  {#if loading}
    <div class="loading-state">Načítavam poznámky…</div>
  {:else if isLocked}
    <UnlockScreen
      {vaultMeta}
      busy={authBusy}
      error={unlockError}
      {biometricAvailable}
      {biometricLabel}
      canRememberDevice={panelState.isDesktop}
      onUnlockPassword={(pw, enroll, remember) => void handleUnlockPassword(pw, enroll, remember)}
      onUnlockRecovery={(rk) => void handleUnlockRecovery(rk)}
      onUnlockBiometric={() => void handleUnlockBiometric()}
      onResetVault={() => void handleResetOrLogout()}
    />
  {:else}
    <main class="workspace" class:wide={isWide}>
      {#if isWide || compactView === 'list'}
        <div class="sidebar-slot">
          <NotesList
            notes={filteredNotes}
            selectedId={selectedNoteId}
            {searchQuery}
            {selectedTag}
            {showTrash}
            trashCount={trashedNotes.length}
            allTags={allTagsWithCounts}
            bind:searchInputEl
            vaultMode={vaultMeta.mode}
            username={vaultMeta.username}
            {syncStatus}
            {dirtyCount}
            ringingIds={ringingNoteIds}
            onOpenAccount={() => {
              authError = null;
              showAccountModal = true;
            }}
            onSearchChange={(v) => (searchQuery = v)}
            onSelectTag={(t) => (selectedTag = t)}
            onToggleTrash={(v) => (showTrash = v)}
            onSelectNote={handleSelectNote}
            onTogglePin={handleTogglePin}
            onDeleteNote={handleSoftDelete}
            onRestoreNote={handleRestoreNote}
            onPermanentDelete={handlePermanentDelete}
            onEmptyTrash={() => void handleEmptyTrash()}
            onReorderNote={(draggedId, targetId, position) =>
              void handleReorderNote(draggedId, targetId, position)}
            onNewNote={handleNewNote}
          />
        </div>
      {/if}

      {#if isWide || compactView === 'editor'}
        <div class="editor-slot">
          {#if selectedNote}
            <NoteEditor
              note={selectedNote}
              isDesktop={panelState.isDesktop}
              fontSize={prefs.fontSize}
              availableTags={allTagNames}
              {saveStatus}
              syncBadge={editorSyncBadge}
              {shortcutHint}
              isRinging={ringingNoteIds.includes(selectedNote.id)}
              autoStartVoice={autoRecordNoteId === selectedNote.id}
              onAutoStartVoiceConsumed={() => (autoRecordNoteId = null)}
              onUpdateTitle={(title) => updateSelectedNote({ title })}
              onUpdateContent={(content) => updateSelectedNote({ content })}
              onUpdateTags={(tags) => updateSelectedNote({ tags }, true)}
              onUpdateColor={(color) => updateSelectedNote({ color }, true)}
              onUpdateAttachments={(attachments) => updateSelectedNote({ attachments }, true)}
              onUpdateReminder={(reminder_at) => {
                chimeMeta.delete(selectedNote.id);
                if (!reminder_at || reminder_at > Date.now()) {
                  ringingNoteIds = ringingNoteIds.filter((x) => x !== selectedNote.id);
                  if (ringingNoteIds.length === 0) void requestUserAttention(false);
                }
                updateSelectedNote({ reminder_at }, true);
              }}
              onChangeFontSize={handleChangeFontSize}
              onDelete={() => void handleSoftDelete(selectedNote.id)}
              onRestore={() => void handleRestoreNote(selectedNote.id)}
              onPermanentDelete={() => void handlePermanentDelete(selectedNote.id)}
            />
          {:else}
            <div class="no-selection">
              <p>Vyber poznámku zo zoznamu alebo vytvor novú.</p>
              <button class="create-btn" onclick={handleNewNote}>+ Nová poznámka</button>
            </div>
          {/if}
        </div>
      {/if}
    </main>
  {/if}

  {#if showAccountModal && !isLocked}
    <AccountModal
      {vaultMeta}
      {syncStatus}
      {dirtyCount}
      {pendingRecoveryKey}
      busy={authBusy}
      error={authError}
      {biometricAvailable}
      {biometricLabel}
      isDesktop={panelState.isDesktop}
      {autostartEnabled}
      {appVersion}
      {updateInfo}
      {updateChecking}
      {updateInstalling}
      {updateProgress}
      {updateError}
      onCheckForUpdate={() => void handleCheckForUpdate(false)}
      onInstallUpdate={() => void handleInstallUpdate()}
      onToggleAutostart={(v) => void handleToggleAutostart(v)}
      onForgetDevice={() => updateVaultMeta({ ...vaultMeta, deviceWrappedMk: null })}
      onEnableBiometric={(pw) => handleEnableBiometric(pw)}
      onDisableBiometric={handleDisableBiometric}
      onClose={() => (showAccountModal = false)}
      onLogin={(p) => void handleLogin(p)}
      onRegister={(p) => void handleRegister(p)}
      onEnableLocalE2ee={(pw) => void handleEnableLocalE2ee(pw)}
      onRefreshSession={(pw) => void handleRefreshSession(pw)}
      onSyncNow={() => void triggerSync({ forceFullPull: true, silent: false })}
      onLockNow={() => void handleLockVault()}
      onLogout={() => void handleResetOrLogout()}
      onConfirmRecoverySaved={() => {
        pendingRecoveryKey = null;
        showAccountModal = false;
      }}
      onClearError={() => (authError = null)}
    />
  {/if}

  {#if undoToast && !isLocked}
    <div class="toast" role="status">
      <span class="toast-text">„{undoToast.title}“ presunutá do koša</span>
      <button
        class="toast-undo"
        onclick={() => undoToast && handleRestoreNote(undoToast.noteId)}
      >
        Späť
      </button>
    </div>
  {/if}
</div>
{/if}

<style>
  .app-shell {
    height: 100vh;
    height: 100dvh;
    width: 100vw;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--bg-app);
    border: none;
    padding-top: env(safe-area-inset-top, 0px);
    padding-bottom: env(safe-area-inset-bottom, 0px);
    padding-left: env(safe-area-inset-left, 0px);
    padding-right: env(safe-area-inset-right, 0px);
  }

  .app-shell.mobile {
    border: none;
  }

  .workspace {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }

  .sidebar-slot {
    width: 100%;
    height: 100%;
    min-height: 0;
  }

  .editor-slot {
    width: 100%;
    height: 100%;
    min-height: 0;
  }

  .workspace.wide .sidebar-slot {
    width: 280px;
    min-width: 240px;
    max-width: 340px;
    flex-shrink: 0;
    border-right: 1px solid var(--border);
  }

  .workspace.wide .editor-slot {
    flex: 1;
    min-width: 0;
  }

  .loading-state,
  .no-selection {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: var(--text-muted);
    padding: 24px;
    text-align: center;
  }

  .create-btn {
    padding: 7px 14px;
    border-radius: var(--radius-sm);
    background: var(--accent);
    color: #ffffff;
    font-size: 13px;
    font-weight: 550;
  }

  .create-btn:hover {
    background: var(--accent-hover);
  }

  .toast {
    position: fixed;
    left: 12px;
    right: 12px;
    bottom: 36px;
    margin: 0 auto;
    max-width: 380px;
    padding: 9px 12px;
    border-radius: var(--radius-md);
    background: var(--text-primary);
    color: var(--bg-surface);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    box-shadow: var(--shadow-md);
    font-size: 12.5px;
    z-index: 50;
  }

  .toast-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .toast-undo {
    font-weight: 650;
    color: var(--accent-text);
    background: var(--bg-surface);
    padding: 3px 9px;
    border-radius: 5px;
    flex-shrink: 0;
  }

  .reminder-alert-stack {
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
  }

  .reminder-alert-banner {
    padding: 7px 10px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12.5px;
    font-weight: 600;
    border-bottom: 1px solid rgba(0, 0, 0, 0.12);
    animation: banner-blink 1.2s ease-in-out infinite;
  }

  .rem-alert-title {
    flex: 1;
    min-width: 0;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: inherit;
    font-weight: 650;
  }

  .rem-alert-actions {
    display: flex;
    gap: 5px;
    flex-shrink: 0;
  }

  .rem-alert-btn {
    padding: 3px 8px;
    border-radius: 5px;
    font-size: 11.5px;
    font-weight: 650;
    background: rgba(255, 255, 255, 0.24);
    color: #ffffff;
  }

  .rem-alert-btn.done {
    background: #ffffff;
    color: #141824;
  }

  .update-banner {
    padding: 6px 10px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    background: var(--accent-soft);
    border-bottom: 1px solid var(--border);
    font-size: 12px;
    color: var(--text-primary);
    flex-shrink: 0;
  }

  .update-banner-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .update-banner-actions {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }

  .update-banner-btn {
    padding: 3px 9px;
    border-radius: 5px;
    background: var(--accent);
    color: #ffffff;
    font-size: 11.5px;
    font-weight: 600;
  }

  .update-banner-btn:hover:not(:disabled) {
    background: var(--accent-hover);
  }

  .update-banner-btn:disabled {
    opacity: 0.7;
    cursor: wait;
  }

  .update-banner-close {
    width: 22px;
    height: 22px;
    border-radius: 4px;
    color: var(--text-muted);
    font-size: 15px;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .update-banner-close:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  @keyframes banner-blink {
    0%, 100% {
      background: #dc2626;
      color: #ffffff;
    }
    50% {
      background: #d97706;
      color: #ffffff;
    }
  }
</style>
