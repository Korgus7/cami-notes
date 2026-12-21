<script lang="ts">
  import { onMount } from 'svelte';
  import type { Note, NoteAttachment, NoteColor } from '$lib/types';
  import { normalizeTag } from '$lib/storage/notesDb';
  import { countWords, renderMarkdown } from '$lib/utils/markdown';
  import { editorElementToMarkdown, markdownToEditorHtml } from '$lib/utils/wysiwyg';
  import {
    createAudioAttachment,
    downloadAttachment,
    formatFileSize,
    isAudioAttachment,
    isImageAttachment,
    processFilesToAttachments
  } from '$lib/utils/attachments';
  import {
    attachmentDataUrl,
    attachmentLoadError,
    attachmentSrc,
    discardAttachmentFiles,
    ensureAttachmentUrl,
    resolveAttachmentUrl
  } from '$lib/utils/attachmentFiles.svelte';
  import {
    startVoiceNoteRecording,
    type AudioRecordingSession
  } from '$lib/utils/audioRecorder';
  import { getCustomNoteStyle, normalizeNoteHexColor } from '$lib/utils/colors';
  import {
    formatReminderTime,
    fromDatetimeLocalValue,
    getTomorrowMorningMs,
    playReminderChime,
    toDatetimeLocalValue
  } from '$lib/utils/reminders';
  import { openExternalUrl, runningInTauri, startAttachmentDrag } from '$lib/tauri/panel';
  import { MAX_FONT_SIZE, MIN_FONT_SIZE } from '$lib/storage/prefs';
  import ColorPickerModal from '$lib/components/ColorPickerModal.svelte';

  interface Props {
    note: Note;
    isDesktop: boolean;
    fontSize: number;
    availableTags: string[];
    saveStatus: 'saved' | 'saving';
    syncBadge: string;
    shortcutHint: string | null;
    isRinging: boolean;
    autoStartVoice?: boolean;
    onAutoStartVoiceConsumed?: () => void;
    onUpdateTitle: (title: string) => void;
    onUpdateContent: (content: string) => void;
    onUpdateTags: (tags: string[]) => void;
    onUpdateColor: (color: NoteColor) => void;
    onUpdateAttachments: (attachments: NoteAttachment[]) => void;
    onUpdateReminder: (reminderAt: number | null) => void;
    onChangeFontSize: (next: number) => void;
    onDelete: () => void;
    onRestore: () => void;
    onPermanentDelete: () => void;
  }

  let {
    note,
    isDesktop,
    fontSize,
    availableTags,
    saveStatus,
    syncBadge,
    shortcutHint,
    isRinging,
    autoStartVoice = false,
    onAutoStartVoiceConsumed,
    onUpdateTitle,
    onUpdateContent,
    onUpdateTags,
    onUpdateColor,
    onUpdateAttachments,
    onUpdateReminder,
    onChangeFontSize,
    onDelete,
    onRestore,
    onPermanentDelete
  }: Props = $props();

  let tagDraft = $state('');
  let editorEl = $state<HTMLDivElement | null>(null);
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let showColorPicker = $state(false);
  let attachBusy = $state(false);
  let attachError = $state<string | null>(null);
  let dragActive = $state(false);
  /** True while one of our own attachments is being dragged out of the app. */
  let draggingOut = false;
  const canDragOut =
    typeof navigator !== 'undefined' && !/Android|iPhone|iPad/i.test(navigator.userAgent);
  let lightboxAttachment = $state<NoteAttachment | null>(null);
  let showReminderPicker = $state(false);
  let showFormatBar = $state(false);
  let reminderDraft = $state('');

  // Active formatting states for toolbar highlight
  let fmtActive = $state({
    heading: false,
    bold: false,
    italic: false,
    bullet: false,
    checklist: false
  });

  // Track last markdown emitted by our own contenteditable so $effect never resets caret while typing
  let lastSyncedMd = '';
  let lastSyncedNoteId = '';
  let isComposing = false;

  const attachments = $derived(note.attachments ?? []);
  const audioAttachments = $derived(attachments.filter(isAudioAttachment));

  // Files stored in chunks are decrypted (and downloaded if needed) for display
  $effect(() => {
    for (const att of attachments) {
      if (isImageAttachment(att) && !isAudioAttachment(att)) ensureAttachmentUrl(att);
    }
  });

  function startDownload(att: NoteAttachment) {
    attachError = null;
    downloadAttachment(att).catch((err) => {
      attachError = `Súbor sa nepodarilo otvoriť: ${err instanceof Error ? err.message : String(err)}`;
    });
  }
  const imageAttachments = $derived(
    attachments.filter((a) => isImageAttachment(a) && !isAudioAttachment(a))
  );
  const fileAttachments = $derived(
    attachments.filter((a) => !isImageAttachment(a) && !isAudioAttachment(a))
  );

  // Voice note recording & playback state
  let recSession: AudioRecordingSession | null = null;
  let isRecording = $state(false);
  let recSeconds = $state(0);
  let recLevel = $state(0);
  let recError = $state<string | null>(null);

  let activeAudioEl: HTMLAudioElement | null = null;
  let playingAudioId = $state<string | null>(null);
  let playProgress = $state(0);
  let playCurrentSec = $state(0);
  let playDurationSec = $state(0);

  onMount(() => {
    return () => {
      if (recSession) {
        recSession.cancel();
        recSession = null;
      }
      stopAudioPlayback();
    };
  });

  function formatSec(sec: number): string {
    const clean = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(clean / 60);
    const s = clean % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  function formatVoiceNoteLabel(name: string): string {
    return name.replace(/\.[^.]+$/, '');
  }

  function stopAudioPlayback() {
    if (activeAudioEl) {
      try {
        activeAudioEl.pause();
        activeAudioEl.src = '';
      } catch {
        // ignore
      }
      activeAudioEl = null;
    }
    playingAudioId = null;
    playProgress = 0;
    playCurrentSec = 0;
    playDurationSec = 0;
  }

  async function handleTogglePlayAudio(att: NoteAttachment) {
    recError = null;
    if (playingAudioId === att.id) {
      stopAudioPlayback();
      return;
    }

    stopAudioPlayback();
    let src: string;
    try {
      src = await resolveAttachmentUrl(att);
    } catch (err) {
      recError = `Hlasovú poznámku sa nepodarilo načítať: ${err instanceof Error ? err.message : String(err)}`;
      return;
    }
    const audio = new Audio(src);
    activeAudioEl = audio;
    playingAudioId = att.id;

    audio.onloadedmetadata = () => {
      if (activeAudioEl === audio && Number.isFinite(audio.duration)) {
        playDurationSec = audio.duration;
      }
    };
    audio.ontimeupdate = () => {
      if (activeAudioEl !== audio) return;
      playCurrentSec = audio.currentTime || 0;
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      playDurationSec = dur;
      playProgress = dur > 0 ? Math.min(100, (playCurrentSec / dur) * 100) : 0;
    };
    audio.onended = () => {
      if (activeAudioEl === audio) {
        stopAudioPlayback();
      }
    };
    audio.onerror = () => {
      if (activeAudioEl === audio) {
        stopAudioPlayback();
        recError = 'Nepodarilo sa prehrať hlasovú poznámku.';
      }
    };

    void audio.play().catch(() => {
      if (activeAudioEl === audio) {
        stopAudioPlayback();
        recError = 'Nepodarilo sa spustiť prehrávanie zvuku.';
      }
    });
  }

  async function handleToggleVoiceRecord() {
    if (note.deleted) return;
    recError = null;

    if (isRecording && recSession) {
      const session = recSession;
      recSession = null;
      isRecording = false;
      recLevel = 0;
      attachBusy = true;
      try {
        const { blob, mimeType, durationSec } = await session.stop();
        const att = await createAudioAttachment(blob, mimeType, durationSec, attachments);
        onUpdateAttachments([...attachments, att]);
      } catch (err) {
        recError =
          err instanceof Error ? err.message : 'Nepodarilo sa uložiť hlasovú poznámku.';
      } finally {
        attachBusy = false;
      }
      return;
    }

    stopAudioPlayback();
    recSeconds = 0;
    recLevel = 0;
    try {
      recSession = await startVoiceNoteRecording({
        onLevel: (lvl) => (recLevel = lvl),
        onSeconds: (sec) => (recSeconds = sec)
      });
      isRecording = true;
    } catch (err) {
      recError = err instanceof Error ? err.message : 'Nepodarilo sa zapnúť mikrofón.';
    }
  }

  function handleCancelVoiceRecord() {
    if (recSession) {
      recSession.cancel();
      recSession = null;
    }
    isRecording = false;
    recSeconds = 0;
    recLevel = 0;
  }

  const activeHexColor = $derived(normalizeNoteHexColor(note.color));
  const customNoteStyle = $derived(getCustomNoteStyle(note.color));

  let lastNoteId = $state('');

  $effect(() => {
    if (note.id !== lastNoteId) {
      lastNoteId = note.id;
      showReminderPicker = false;
      showColorPicker = false;
      attachError = null;
      recError = null;
      lightboxAttachment = null;
      handleCancelVoiceRecord();
      stopAudioPlayback();
    }
  });

  $effect(() => {
    if (autoStartVoice && note.id === lastNoteId && !note.deleted && !isRecording) {
      onAutoStartVoiceConsumed?.();
      void handleToggleVoiceRecord();
    }
  });

  $effect(() => {
    const el = editorEl;
    const content = note.content;
    const id = note.id;
    if (!el) return;
    if (isComposing && id === lastSyncedNoteId) return;
    if (id !== lastSyncedNoteId || content !== lastSyncedMd) {
      lastSyncedNoteId = id;
      lastSyncedMd = content;
      el.innerHTML = markdownToEditorHtml(content);
    }
  });

  function syncFromEditor() {
    if (!editorEl || note.deleted) return;
    const md = editorElementToMarkdown(editorEl);
    lastSyncedNoteId = note.id;
    lastSyncedMd = md;
    if (md !== note.content) {
      onUpdateContent(md);
    }
    if (showFormatBar && !isComposing) {
      refreshFormatState();
    }
  }

  function handleEditorInput() {
    if (isComposing) return;
    syncFromEditor();
  }

  function handleCompositionStart() {
    isComposing = true;
  }

  function handleCompositionEnd() {
    isComposing = false;
    syncFromEditor();
  }

  function findAncestorInEditor(tagNames: string[]): HTMLElement | null {
    if (!editorEl) return null;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    let node: Node | null = sel.anchorNode;
    if (!node || !editorEl.contains(node)) return null;
    while (node && node !== editorEl) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        if (tagNames.includes(el.tagName.toLowerCase())) {
          return el;
        }
      }
      node = node.parentNode;
    }
    return null;
  }

  function refreshFormatState() {
    if (!editorEl || !showFormatBar || isComposing) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.anchorNode || !editorEl.contains(sel.anchorNode)) {
      fmtActive = {
        heading: false,
        bold: false,
        italic: false,
        bullet: false,
        checklist: false
      };
      return;
    }
    const li = findAncestorInEditor(['li']);
    const isTask = Boolean(li && li.querySelector(':scope > input[type="checkbox"]'));
    fmtActive = {
      heading: Boolean(findAncestorInEditor(['h1', 'h2', 'h3'])),
      bold: document.queryCommandState('bold'),
      italic: document.queryCommandState('italic'),
      bullet: Boolean(li && !isTask && li.closest('ul')),
      checklist: isTask
    };
  }

  function ensureEditorFocused() {
    if (!editorEl || note.deleted) return false;
    editorEl.focus();
    const sel = window.getSelection();
    if (sel && (sel.rangeCount === 0 || !editorEl.contains(sel.anchorNode))) {
      const range = document.createRange();
      range.selectNodeContents(editorEl);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    return true;
  }

  function placeCaretAtEnd(el: HTMLElement) {
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function createTaskLi(initialText = ''): HTMLLIElement {
    const li = document.createElement('li');
    li.className = 'task-item';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'md-task-checkbox';
    cb.setAttribute('contenteditable', 'false');
    li.appendChild(cb);
    li.appendChild(document.createTextNode(initialText ? ` ${initialText}` : '\u00a0'));
    return li;
  }

  function toggleBold() {
    if (!ensureEditorFocused()) return;
    document.execCommand('bold');
    syncFromEditor();
  }

  function toggleItalic() {
    if (!ensureEditorFocused()) return;
    document.execCommand('italic');
    syncFromEditor();
  }

  function toggleHeading() {
    if (!ensureEditorFocused()) return;
    const existing = findAncestorInEditor(['h1', 'h2', 'h3']);
    document.execCommand('formatBlock', false, existing ? 'P' : 'H2');
    syncFromEditor();
  }

  function toggleBulletList() {
    if (!ensureEditorFocused()) return;
    const taskLi = findAncestorInEditor(['li']);
    if (taskLi && taskLi.querySelector(':scope > input[type="checkbox"]')) {
      taskLi.querySelector(':scope > input[type="checkbox"]')?.remove();
      taskLi.classList.remove('task-item', 'task-done');
      taskLi.closest('ul')?.classList.remove('task-list');
      syncFromEditor();
      return;
    }
    document.execCommand('insertUnorderedList');
    syncFromEditor();
  }

  function toggleChecklist() {
    if (!ensureEditorFocused() || !editorEl) return;

    const existingLi = findAncestorInEditor(['li']);
    if (existingLi) {
      const cb = existingLi.querySelector(':scope > input[type="checkbox"]');
      if (cb) {
        // Convert task item back to regular paragraph
        cb.remove();
        const p = document.createElement('p');
        p.innerHTML = existingLi.innerHTML.replace(/^(&nbsp;|\s)+/, '') || '<br>';
        const ul = existingLi.parentElement;
        if (ul && ul.children.length === 1) {
          ul.replaceWith(p);
        } else {
          existingLi.remove();
          ul?.after(p);
        }
        placeCaretAtEnd(p);
        syncFromEditor();
        return;
      } else {
        // Convert normal list item into task item
        const newCb = document.createElement('input');
        newCb.type = 'checkbox';
        newCb.className = 'md-task-checkbox';
        newCb.setAttribute('contenteditable', 'false');
        existingLi.classList.add('task-item');
        existingLi.closest('ul')?.classList.add('task-list');
        existingLi.prepend(document.createTextNode(' '));
        existingLi.prepend(newCb);
        placeCaretAtEnd(existingLi);
        syncFromEditor();
        return;
      }
    }

    const block = findAncestorInEditor(['p', 'div', 'h1', 'h2', 'h3', 'blockquote']);
    const text = block ? (block.textContent ?? '').trim() : '';
    const ul = document.createElement('ul');
    ul.className = 'task-list';
    const li = createTaskLi(text);
    ul.appendChild(li);

    if (block && block !== editorEl) {
      block.replaceWith(ul);
    } else {
      editorEl.appendChild(ul);
    }
    placeCaretAtEnd(li);
    syncFromEditor();
  }

  function handleUndo() {
    if (!ensureEditorFocused()) return;
    document.execCommand('undo');
    syncFromEditor();
  }

  function handleRedo() {
    if (!ensureEditorFocused()) return;
    document.execCommand('redo');
    syncFromEditor();
  }

  function toggleReminderPicker() {
    showReminderPicker = !showReminderPicker;
    if (showReminderPicker) {
      const base = note.reminder_at ?? Date.now() + 15 * 60_000;
      reminderDraft = toDatetimeLocalValue(base);
    }
  }

  function applyReminderMs(ms: number | null) {
    onUpdateReminder(ms);
    if (ms) {
      reminderDraft = toDatetimeLocalValue(ms);
    } else {
      showReminderPicker = false;
    }
  }

  async function addFiles(files: FileList | File[]) {
    if (note.deleted || attachBusy) return;
    attachBusy = true;
    attachError = null;
    try {
      const { added, errors } = await processFilesToAttachments(files, attachments);
      if (added.length > 0) {
        onUpdateAttachments([...attachments, ...added]);
      }
      if (errors.length > 0) {
        attachError = errors[0];
      }
    } finally {
      attachBusy = false;
    }
  }

  function removeAttachment(id: string) {
    if (note.deleted) return;
    if (lightboxAttachment?.id === id) {
      lightboxAttachment = null;
    }
    const removed = attachments.filter((a) => a.id === id);
    onUpdateAttachments(attachments.filter((a) => a.id !== id));
    void discardAttachmentFiles(removed);
  }

  function handleFileInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      void addFiles(input.files);
    }
    input.value = '';
  }

  function htmlClipboardToCleanText(html: string): string {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelectorAll('script, style, meta, link').forEach((el) => el.remove());

      const walk = (node: Node): string => {
        if (node.nodeType === Node.TEXT_NODE) {
          return (node.textContent ?? '').replace(/\u00a0/g, ' ');
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return '';
        const el = node as HTMLElement;
        const tag = el.tagName.toLowerCase();

        if (tag === 'br') return '\n';

        const inner = Array.from(el.childNodes).map(walk).join('');

        if (tag === 'li') {
          const clean = inner.trim();
          return clean ? `- ${clean}\n` : '';
        }
        if (tag === 'tr') {
          return inner.trim() + '\n';
        }
        if (tag === 'td' || tag === 'th') {
          return inner.trim() + '  ';
        }
        if (/^h[1-6]$/.test(tag)) {
          const clean = inner.trim();
          return clean ? `\n${clean}\n\n` : '';
        }
        if (tag === 'p' || tag === 'div' || tag === 'section' || tag === 'article' || tag === 'blockquote' || tag === 'pre') {
          const clean = inner.replace(/^\n+|\n+$/g, '');
          return clean ? `${clean}\n` : '\n';
        }
        if (tag === 'ul' || tag === 'ol') {
          return `\n${inner}\n`;
        }
        return inner;
      };

      return walk(doc.body)
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    } catch {
      return '';
    }
  }

  function handleEditorPaste(e: ClipboardEvent) {
    if (note.deleted || !e.clipboardData) return;
    const files: File[] = [];
    for (const item of Array.from(e.clipboardData.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      void addFiles(files);
      return;
    }

    const rawPlain = e.clipboardData.getData('text/plain') ?? '';
    const rawHtml = e.clipboardData.getData('text/html') ?? '';
    if (!rawPlain && !rawHtml) return;

    let cleanText = rawPlain
      .replace(/\r\n?/g, '\n')
      .replace(/[\u2028\u2029]/g, '\n')
      .replace(/\u00a0/g, ' ');

    // If plain text collapsed newlines into one line, recover line breaks from HTML
    if (
      rawHtml &&
      !cleanText.includes('\n') &&
      /<(br|p|div|li|tr|h[1-6])\b/i.test(rawHtml)
    ) {
      const fromHtml = htmlClipboardToCleanText(rawHtml);
      if (fromHtml.includes('\n')) {
        cleanText = fromHtml;
      }
    }

    e.preventDefault();
    if (!ensureEditorFocused()) return;
    document.execCommand('insertText', false, cleanText);
    syncFromEditor();
  }

  function handlePrintNote() {
    window.print();
  }

  function dragHasFiles(e: DragEvent): boolean {
    return Boolean(e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files'));
  }

  function handleDragEnter(e: DragEvent) {
    if (note.deleted || draggingOut || !dragHasFiles(e)) return;
    e.preventDefault();
    dragActive = true;
  }

  function handleDragOver(e: DragEvent) {
    if (!dragHasFiles(e)) return;
    // Always cancel the default so WebView2 never navigates to the dropped file.
    e.preventDefault();
    if (note.deleted || draggingOut) {
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
      return;
    }
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    dragActive = true;
  }

  function handleDragLeave(e: DragEvent) {
    const pane = e.currentTarget as HTMLElement;
    const next = e.relatedTarget as Node | null;
    if (!next || !pane.contains(next)) {
      dragActive = false;
    }
  }

  function handleDrop(e: DragEvent) {
    dragActive = false;
    if (!dragHasFiles(e)) return;
    e.preventDefault();
    if (note.deleted || draggingOut) return;
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      void addFiles(Array.from(files));
    }
  }

  async function handleAttachmentDragStart(e: DragEvent, att: NoteAttachment) {
    if (!canDragOut) {
      e.preventDefault();
      return;
    }
    if (!runningInTauri()) {
      // Plain Chromium browser: let it save the file via DownloadURL.
      const src = attachmentSrc(att);
      if (e.dataTransfer && src) {
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setData('DownloadURL', `${att.mimeType}:${att.name}:${src}`);
        e.dataTransfer.setData('text/uri-list', src);
      }
      return;
    }
    // In the desktop app hand the drag to Windows with a real temporary file.
    e.preventDefault();
    if (draggingOut) return;
    draggingOut = true;
    try {
      await startAttachmentDrag(att.name, await attachmentDataUrl(att));
    } catch (err) {
      attachError = `Súbor sa nepodarilo vytiahnuť: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      draggingOut = false;
      dragActive = false;
    }
  }

  const printHtml = $derived(renderMarkdown(note.content));
  const printDate = $derived(
    new Intl.DateTimeFormat('sk-SK', {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(new Date(note.updated_at))
  );

  const plainForStats = $derived(
    note.content
      .replace(/```[\s\S]*?```/g, (m) => m.replace(/```/g, ''))
      .replace(/^\s*#{1,6}\s+/gm, '')
      .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, '')
      .replace(/^\s*[-*+>]\s+/gm, '')
      .replace(/[*_`~]/g, '')
  );
  const stats = $derived(countWords(plainForStats));

  const tagSuggestions = $derived(
    availableTags.filter((t) => !note.tags.includes(t))
  );

  function addTagFromDraft() {
    const parts = tagDraft
      .split(/[,\s]+/)
      .map(normalizeTag)
      .filter(Boolean);
    if (parts.length === 0) {
      tagDraft = '';
      return;
    }
    const next = Array.from(new Set([...note.tags, ...parts]));
    onUpdateTags(next);
    tagDraft = '';
  }

  function removeTag(tag: string) {
    onUpdateTags(note.tags.filter((t) => t !== tag));
  }

  function handleTagKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTagFromDraft();
    } else if (e.key === 'Backspace' && tagDraft === '' && note.tags.length > 0) {
      onUpdateTags(note.tags.slice(0, -1));
    }
  }

  function handleEditorKeydown(e: KeyboardEvent) {
    if (note.deleted) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'b') {
        e.preventDefault();
        toggleBold();
      } else if (k === 'i') {
        e.preventDefault();
        toggleItalic();
      }
      return;
    }

    // Smart Enter inside a checklist item: create next unchecked item or exit list when empty
    if (e.key === 'Enter' && !e.shiftKey) {
      const li = findAncestorInEditor(['li']);
      if (li && li.querySelector(':scope > input[type="checkbox"]')) {
        e.preventDefault();
        const text = (li.textContent ?? '').replace(/\u00a0/g, '').trim();
        if (!text) {
          const ul = li.parentElement;
          const p = document.createElement('p');
          p.innerHTML = '<br>';
          if (ul && ul.children.length === 1) {
            ul.replaceWith(p);
          } else {
            li.remove();
            ul?.after(p);
          }
          placeCaretAtEnd(p);
        } else {
          const nextLi = createTaskLi('');
          li.after(nextLi);
          placeCaretAtEnd(nextLi);
        }
        syncFromEditor();
      }
    }
  }

  function handleEditorClick(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    if (target instanceof HTMLInputElement && target.classList.contains('md-task-checkbox')) {
      if (note.deleted) {
        e.preventDefault();
        return;
      }
      if (target.checked) {
        target.setAttribute('checked', '');
        target.closest('li')?.classList.add('task-done');
      } else {
        target.removeAttribute('checked');
        target.closest('li')?.classList.remove('task-done');
      }
      syncFromEditor();
      return;
    }

    const anchor = target.closest('a');
    if (anchor && anchor.href && (e.ctrlKey || e.metaKey || note.deleted)) {
      e.preventDefault();
      openExternalUrl(anchor.href).catch(() => {});
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<section
  class="editor-pane"
  class:has-tint={Boolean(customNoteStyle)}
  class:drag-over={dragActive}
  style={customNoteStyle}
  ondragenter={handleDragEnter}
  ondragover={handleDragOver}
  ondragleave={handleDragLeave}
  ondrop={handleDrop}
>
  <input
    bind:this={fileInputEl}
    type="file"
    multiple
    class="sr-file-input"
    onchange={handleFileInputChange}
  />
  {#if note.deleted}
    <div class="trash-banner">
      <span>Táto poznámka je v koši.</span>
      <div class="trash-banner-actions">
        <button class="banner-btn" onclick={onRestore}>Obnoviť</button>
        <button class="banner-btn danger" onclick={onPermanentDelete}>Zmazať natrvalo</button>
      </div>
    </div>
  {/if}

  <div class="editor-head">
    <div class="note-action-bar">
      <div class="head-actions">
        {#if !note.deleted}
          <button
            type="button"
            class="head-btn mic-btn"
            class:recording={isRecording}
            disabled={attachBusy && !isRecording}
            onclick={() => void handleToggleVoiceRecord()}
            title={isRecording
              ? 'Zastaviť a uložiť hlasovú poznámku'
              : 'Nahrať hlasovú poznámku'}
            aria-label={isRecording ? 'Zastaviť nahrávanie' : 'Nahrať hlasovú poznámku'}
          >
            {#if isRecording}
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <rect x="6" y="6" width="12" height="12" rx="2" />
              </svg>
            {:else}
              <svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor">
                <path d="M12 2a3.5 3.5 0 0 0-3.5 3.5v6a3.5 3.5 0 1 0 7 0v-6A3.5 3.5 0 0 0 12 2Z" />
                <path d="M6.5 11.5a1 1 0 1 0-2 0 7.5 7.5 0 0 0 6.5 7.43V21H8.5a1 1 0 1 0 0 2h7a1 1 0 1 0 0-2H13v-2.07a7.5 7.5 0 0 0 6.5-7.43 1 1 0 1 0-2 0 5.5 5.5 0 1 1-11 0Z" />
              </svg>
            {/if}
          </button>
          <button
            type="button"
            class="head-btn"
            disabled={attachBusy}
            onclick={() => fileInputEl?.click()}
            title="Priložiť fotku alebo súbor (funguje aj Ctrl+V / potiahnutie)"
            aria-label="Priložiť prílohu"
          >
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
              <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          </button>
          <button
            type="button"
            class="head-btn palette-btn"
            class:has-color={Boolean(activeHexColor)}
            onclick={() => (showColorPicker = true)}
            title="Vybrať vlastnú farbu pozadia poznámky"
            aria-label="Farba poznámky"
          >
            <svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor">
              <path fill-rule="evenodd" clip-rule="evenodd" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10c1.38 0 2.5-1.12 2.5-2.5 0-.64-.24-1.23-.64-1.67-.38-.42-.61-.96-.61-1.58 0-1.24 1.01-2.25 2.25-2.25h2.25c2.9 0 5.25-2.35 5.25-5.25C23 5.24 17.97 2 12 2ZM6.75 11.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm3.25-4a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm4.75 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm3.5 4a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z" />
            </svg>
          </button>
          <button
            type="button"
            class="head-btn"
            onmousedown={(e) => e.preventDefault()}
            onclick={handleUndo}
            title="Späť (Ctrl+Z)"
            aria-label="Späť"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 14 4 9l5-5" />
              <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
            </svg>
          </button>
          <button
            type="button"
            class="head-btn"
            onmousedown={(e) => e.preventDefault()}
            onclick={handleRedo}
            title="Znova (Ctrl+Y)"
            aria-label="Znova"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
              <path d="m15 14 5-5-5-5" />
              <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
            </svg>
          </button>
          <button
            type="button"
            class="head-btn bell-btn"
            class:has-reminder={Boolean(note.reminder_at)}
            class:ringing={isRinging}
            onclick={toggleReminderPicker}
            title={note.reminder_at
              ? `Pripomienka: ${formatReminderTime(note.reminder_at)}`
              : 'Nastaviť pripomienku (dátum a čas)'}
            aria-label="Pripomienka"
          >
            <svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor">
              <path d="M12 2a2 2 0 0 0-2 2v.29A6.99 6.99 0 0 0 5 11v4.29l-1.71 1.7A1 1 0 0 0 4 19h16a1 1 0 0 0 .71-1.71L19 15.29V11a6.99 6.99 0 0 0-5-6.71V4a2 2 0 0 0-2-2Zm-2.5 18a2.5 2.5 0 0 0 5 0h-5Z" />
            </svg>
          </button>
          {#if isDesktop}
            <button
              type="button"
              class="head-btn"
              onclick={handlePrintNote}
              title="Vytlačiť poznámku (Ctrl+P)"
              aria-label="Vytlačiť poznámku"
            >
              <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                <path d="M6 9V3h12v6" />
                <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                <rect x="6" y="14" width="12" height="7" rx="1" />
              </svg>
            </button>
          {/if}
          <button type="button" class="head-btn danger" onclick={onDelete} title="Presunúť do koša" aria-label="Presunúť do koša">
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 6h18" />
              <path d="M8 6V4a1.5 1.5 0 0 1 1.5-1.5h5A1.5 1.5 0 0 1 16 4v2" />
              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
              <path d="M10 11v6M14 11v6" />
            </svg>
          </button>
        {/if}
      </div>
    </div>

    <div class="title-row">
      <input
        type="text"
        class="title-input"
        placeholder="Názov poznámky…"
        value={note.title}
        disabled={note.deleted}
        oninput={(e) => onUpdateTitle(e.currentTarget.value)}
      />
      {#if !note.deleted}
        <button
          type="button"
          class="head-btn fmt-toggle-btn"
          class:active={showFormatBar}
          onmousedown={(e) => e.preventDefault()}
          onclick={() => (showFormatBar = !showFormatBar)}
          title={showFormatBar ? 'Skryť úpravu textu' : 'Úprava textu a veľkosť písma'}
          aria-label="Úprava textu"
          aria-expanded={showFormatBar}
        >
          <span class="aa-glyph">Aa</span>
        </button>
      {/if}
    </div>
  </div>

  {#if showReminderPicker && !note.deleted}
    <div class="reminder-bar">
      <div class="reminder-top">
        <input
          type="datetime-local"
          class="reminder-input"
          bind:value={reminderDraft}
          onchange={() => {
            const ms = fromDatetimeLocalValue(reminderDraft);
            if (ms) applyReminderMs(ms);
          }}
        />
        <button
          type="button"
          class="rem-btn primary"
          onclick={() => {
            const ms = fromDatetimeLocalValue(reminderDraft);
            if (ms) {
              applyReminderMs(ms);
              showReminderPicker = false;
            }
          }}
        >
          Nastaviť
        </button>
      </div>
      <div class="reminder-presets">
        <button
          type="button"
          class="rem-chip"
          onclick={() => {
            applyReminderMs(Date.now() + 15 * 60_000);
            showReminderPicker = false;
          }}
        >
          +15 min
        </button>
        <button
          type="button"
          class="rem-chip"
          onclick={() => {
            applyReminderMs(Date.now() + 60 * 60_000);
            showReminderPicker = false;
          }}
        >
          +1 hod
        </button>
        <button
          type="button"
          class="rem-chip"
          onclick={() => {
            applyReminderMs(getTomorrowMorningMs(9));
            showReminderPicker = false;
          }}
        >
          Zajtra 9:00
        </button>
        <button
          type="button"
          class="rem-chip"
          onclick={() => playReminderChime()}
          title="Vyskúšať zvuk pripomienky"
        >
          <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true">
            <path d="M11 4.7a1 1 0 0 0-1.64-.77L5.3 7.5H3a1.5 1.5 0 0 0-1.5 1.5v6A1.5 1.5 0 0 0 3 16.5h2.3l4.06 3.57A1 1 0 0 0 11 19.3V4.7Z" />
            <path d="M14.7 8.4a1 1 0 0 1 1.4 0 5.1 5.1 0 0 1 0 7.2 1 1 0 1 1-1.4-1.42 3.1 3.1 0 0 0 0-4.36 1 1 0 0 1 0-1.42Z" />
          </svg>
          <span>Test</span>
        </button>
        {#if note.reminder_at}
          <button
            type="button"
            class="rem-chip danger"
            onclick={() => applyReminderMs(null)}
          >
            Zrušiť
          </button>
        {/if}
      </div>
    </div>
  {:else if note.reminder_at && !note.deleted}
    <div class="reminder-pill-row">
      <button
        type="button"
        class="active-reminder-pill"
        class:ringing={isRinging}
        onclick={toggleReminderPicker}
      >
        <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true">
          <path d="M12 2a2 2 0 0 0-2 2v.29A6.99 6.99 0 0 0 5 11v4.29l-1.71 1.7A1 1 0 0 0 4 19h16a1 1 0 0 0 .71-1.71L19 15.29V11a6.99 6.99 0 0 0-5-6.71V4a2 2 0 0 0-2-2Zm-2.5 18a2.5 2.5 0 0 0 5 0h-5Z" />
        </svg>
        <span>{formatReminderTime(note.reminder_at)}</span>
      </button>
      <button
        type="button"
        class="rem-clear-x"
        onclick={() => applyReminderMs(null)}
        title="Zrušiť pripomienku"
      >
        ×
      </button>
    </div>
  {/if}

  <div class="tags-row">
    {#each note.tags as tag (tag)}
      <span class="tag-chip">
        #{tag}
        {#if !note.deleted}
          <button
            type="button"
            class="tag-remove"
            onclick={() => removeTag(tag)}
            title="Odstrániť štítok"
          >
            ×
          </button>
        {/if}
      </span>
    {/each}

    {#if !note.deleted}
      <input
        type="text"
        class="tag-input"
        list="existing-tags-list"
        placeholder="+ štítok"
        bind:value={tagDraft}
        onkeydown={handleTagKeydown}
        onblur={addTagFromDraft}
      />
      <datalist id="existing-tags-list">
        {#each tagSuggestions as suggestion (suggestion)}
          <option value={suggestion}></option>
        {/each}
      </datalist>
    {/if}
  </div>

  {#if !note.deleted && showFormatBar}
    <div class="toolbar">
      <div class="fmt-tools">
        <button
          type="button"
          class="fmt-btn"
          class:active={fmtActive.heading}
          onmousedown={(e) => e.preventDefault()}
          onclick={toggleHeading}
          title="Nadpis"
          aria-label="Nadpis"
        >
          <span class="fmt-glyph">H</span>
        </button>
        <button
          type="button"
          class="fmt-btn"
          class:active={fmtActive.bold}
          onmousedown={(e) => e.preventDefault()}
          onclick={toggleBold}
          title="Tučné (Ctrl+B)"
          aria-label="Tučné"
        >
          <span class="fmt-glyph bold">B</span>
        </button>
        <button
          type="button"
          class="fmt-btn"
          class:active={fmtActive.italic}
          onmousedown={(e) => e.preventDefault()}
          onclick={toggleItalic}
          title="Kurzíva (Ctrl+I)"
          aria-label="Kurzíva"
        >
          <span class="fmt-glyph italic">I</span>
        </button>
        <span class="fmt-sep" aria-hidden="true"></span>
        <button
          type="button"
          class="fmt-btn"
          class:active={fmtActive.bullet}
          onmousedown={(e) => e.preventDefault()}
          onclick={toggleBulletList}
          title="Odrážkový zoznam"
          aria-label="Zoznam"
        >
          <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor">
            <circle cx="12" cy="12" r="3.4" />
          </svg>
        </button>
        <button
          type="button"
          class="fmt-btn"
          class:active={fmtActive.checklist}
          onmousedown={(e) => e.preventDefault()}
          onclick={toggleChecklist}
          title="Úloha (zaškrtávacie políčko)"
          aria-label="Úloha"
        >
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3.5" y="3.5" width="17" height="17" rx="3" />
            <path d="m8 12.2 2.8 2.8 5.6-6" />
          </svg>
        </button>
        <span class="fmt-sep" aria-hidden="true"></span>
        <button
          type="button"
          class="fmt-btn fs-btn fs-small"
          disabled={fontSize <= MIN_FONT_SIZE}
          onmousedown={(e) => e.preventDefault()}
          onclick={() => onChangeFontSize(fontSize - 1)}
          title="Zmenšiť písmo"
          aria-label="Zmenšiť písmo"
        >
          A
        </button>
        <button
          type="button"
          class="fmt-btn fs-btn fs-large"
          disabled={fontSize >= MAX_FONT_SIZE}
          onmousedown={(e) => e.preventDefault()}
          onclick={() => onChangeFontSize(fontSize + 1)}
          title="Zväčšiť písmo"
          aria-label="Zväčšiť písmo"
        >
          A
        </button>
      </div>
    </div>
  {/if}

  {#if isRecording || recError}
    <div class="rec-bar" class:error={Boolean(recError)}>
      {#if isRecording}
        <span class="rec-dot"></span>
        <span class="rec-text">Nahrávam… <strong>{formatSec(recSeconds)}</strong></span>
        <div class="rec-level-track" aria-hidden="true">
          <div class="rec-level-fill" style="width: {Math.max(8, Math.round(recLevel * 100))}%"></div>
        </div>
        <button
          type="button"
          class="rec-btn primary"
          onclick={() => void handleToggleVoiceRecord()}
        >
          Uložiť
        </button>
        <button type="button" class="rec-btn" onclick={handleCancelVoiceRecord}>
          Zrušiť
        </button>
      {:else if recError}
        <span class="rec-text">{recError}</span>
        <button type="button" class="ai-dismiss" onclick={() => (recError = null)}>×</button>
      {/if}
    </div>
  {/if}

  {#if audioAttachments.length > 0}
    <div class="voice-notes-tray">
      {#each audioAttachments as audio (audio.id)}
        {@const isPlaying = playingAudioId === audio.id}
        <div class="voice-note-row" class:playing={isPlaying}>
          <button
            type="button"
            class="voice-note-play"
            draggable={canDragOut}
            ondragstart={(e) => handleAttachmentDragStart(e, audio)}
            onclick={() => handleTogglePlayAudio(audio)}
            title={isPlaying ? 'Zastaviť prehrávanie' : 'Prehrať hlasovú poznámku'}
          >
            <span class="vn-icon" aria-hidden="true">
              {#if isPlaying}
                <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                  <rect x="6" y="5" width="4" height="14" rx="1" />
                  <rect x="14" y="5" width="4" height="14" rx="1" />
                </svg>
              {:else}
                <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                  <polygon points="7 5 19 12 7 19 7 5" />
                </svg>
              {/if}
            </span>
            <span class="vn-info">
              <span class="vn-top">
                <span class="vn-name">{formatVoiceNoteLabel(audio.name)}</span>
                <span class="vn-meta">
                  {#if isPlaying}
                    {formatSec(playCurrentSec)}{playDurationSec > 0 ? ` / ${formatSec(playDurationSec)}` : ''}
                  {:else}
                    {formatFileSize(audio.size)}
                  {/if}
                </span>
              </span>
              {#if isPlaying}
                <span class="vn-track" aria-hidden="true">
                  <span class="vn-fill" style="width: {playProgress}%"></span>
                </span>
              {/if}
            </span>
          </button>
          {#if !note.deleted}
            <button
              type="button"
              class="file-remove"
              onclick={() => {
                if (playingAudioId === audio.id) stopAudioPlayback();
                removeAttachment(audio.id);
              }}
              title="Odstrániť hlasovú poznámku"
              aria-label="Odstrániť hlasovú poznámku"
            >
              ×
            </button>
          {/if}
        </div>
      {/each}
    </div>
  {/if}

  <div class="editor-body">
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      bind:this={editorEl}
      class="wysiwyg-editor markdown-body"
      contenteditable={!note.deleted}
      tabindex={note.deleted ? -1 : 0}
      role="textbox"
      aria-multiline="true"
      aria-label="Obsah poznámky"
      data-placeholder="Začni písať poznámku…"
      spellcheck={isDesktop}
      autocapitalize="sentences"
      oncompositionstart={handleCompositionStart}
      oncompositionend={handleCompositionEnd}
      oninput={handleEditorInput}
      onkeyup={refreshFormatState}
      onmouseup={refreshFormatState}
      onfocus={refreshFormatState}
      onkeydown={handleEditorKeydown}
      onpaste={handleEditorPaste}
      onclick={handleEditorClick}
    ></div>
  </div>

  {#if attachBusy || attachError || imageAttachments.length > 0 || fileAttachments.length > 0}
    <div class="attachments-tray">
      {#if attachBusy}
        <div class="attach-status">Spracúvam prílohu…</div>
      {/if}

      {#if attachError}
        <div class="attach-error" role="alert">
          <span>{attachError}</span>
          <button type="button" class="ai-dismiss" onclick={() => (attachError = null)}>×</button>
        </div>
      {/if}

      {#if imageAttachments.length > 0}
        <div class="photo-grid">
          {#each imageAttachments as img (img.id)}
            <div class="photo-thumb-wrap">
              <button
                type="button"
                class="photo-thumb-btn"
                draggable={canDragOut}
                ondragstart={(e) => handleAttachmentDragStart(e, img)}
                onclick={() => (lightboxAttachment = img)}
                title="{img.name} ({formatFileSize(img.size)}) – klikni pre zväčšenie, potiahni von pre uloženie"
              >
                {#if attachmentSrc(img)}
                  <img src={attachmentSrc(img)} alt={img.name} class="photo-thumb" loading="lazy" draggable="false" />
                {:else}
                  <span class="photo-thumb photo-loading" title={attachmentLoadError(img) ?? 'Načítavam…'}>
                    {attachmentLoadError(img) ? '!' : '…'}
                  </span>
                {/if}
              </button>
              {#if !note.deleted}
                <button
                  type="button"
                  class="thumb-remove"
                  onclick={() => removeAttachment(img.id)}
                  title="Odstrániť fotku"
                >
                  ×
                </button>
              {/if}
            </div>
          {/each}
        </div>
      {/if}

      {#if fileAttachments.length > 0}
        <div class="file-list">
          {#each fileAttachments as file (file.id)}
            <div class="file-chip">
              <button
                type="button"
                class="file-download"
                draggable={canDragOut}
                ondragstart={(e) => handleAttachmentDragStart(e, file)}
                onclick={() => startDownload(file)}
                title="Stiahnuť {file.name} (alebo potiahni von)"
              >
                <span class="file-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                  </svg>
                </span>
                <span class="file-name">{file.name}</span>
                <span class="file-size">{formatFileSize(file.size)}</span>
              </button>
              {#if !note.deleted}
                <button
                  type="button"
                  class="file-remove"
                  onclick={() => removeAttachment(file.id)}
                  title="Odstrániť súbor"
                >
                  ×
                </button>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  {#if dragActive}
    <div class="drop-overlay">
      <span>Pusti sem fotku alebo súbor na priloženie</span>
    </div>
  {/if}

  {#if lightboxAttachment}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="lightbox-backdrop"
      onclick={(e) => {
        if (e.target === e.currentTarget) lightboxAttachment = null;
      }}
    >
      <div class="lightbox-card">
        <div class="lightbox-head">
          <span class="lightbox-title">
            {lightboxAttachment.name} ({formatFileSize(lightboxAttachment.size)})
          </span>
          <div class="lightbox-actions">
            <button
              type="button"
              class="ai-res-btn primary"
              onclick={() => lightboxAttachment && startDownload(lightboxAttachment)}
            >
              Stiahnuť
            </button>
            <button
              type="button"
              class="ai-res-btn"
              onclick={() => (lightboxAttachment = null)}
            >
              Zavrieť
            </button>
          </div>
        </div>
        <div class="lightbox-img-wrap">
          <img
            src={attachmentSrc(lightboxAttachment) ?? undefined}
            alt={lightboxAttachment.name}
            class="lightbox-img"
            draggable={canDragOut}
            ondragstart={(e) => lightboxAttachment && handleAttachmentDragStart(e, lightboxAttachment)}
          />
        </div>
      </div>
    </div>
  {/if}

  <article class="print-sheet" aria-hidden="true">
    <h1>{note.title.trim() || 'Bez názvu'}</h1>
    <div class="print-meta">
      {printDate}
      {#if note.tags.length > 0}
        · {note.tags.map((t) => `#${t}`).join(' ')}
      {/if}
    </div>
    <div class="markdown-body">
      {@html printHtml}
    </div>
    {#if imageAttachments.length > 0}
      <div class="print-photos">
        {#each imageAttachments as img (img.id)}
          {#if attachmentSrc(img)}
            <img src={attachmentSrc(img)} alt={img.name} class="print-photo" />
          {/if}
        {/each}
      </div>
    {/if}
  </article>

  <footer class="status-bar">
    <span class="status-left">
      <span class="status-dot" class:saving={saveStatus === 'saving'}></span>
      {saveStatus === 'saving' ? 'Ukladám…' : syncBadge}
    </span>
    <span class="status-right">
      {stats.words} slov · {stats.chars} znakov
      {#if shortcutHint}
        <span class="shortcut-pill">{shortcutHint}</span>
      {/if}
    </span>
  </footer>
  {#if showColorPicker && !note.deleted}
    <ColorPickerModal
      initialColor={activeHexColor}
      noteTitle={note.title}
      onApply={(hex) => {
        onUpdateColor(hex);
        showColorPicker = false;
      }}
      onReset={() => {
        onUpdateColor('default');
        showColorPicker = false;
      }}
      onClose={() => (showColorPicker = false)}
    />
  {/if}
</section>

<style>
  .editor-pane {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--bg-surface);
    transition: background-color 0.16s ease;
  }

  .sr-file-input {
    display: none;
  }

  .editor-pane.drag-over {
    outline: 2px dashed var(--accent);
    outline-offset: -3px;
  }

  .drop-overlay {
    position: absolute;
    inset: 8px;
    border-radius: var(--radius-md);
    background: rgba(79, 70, 229, 0.14);
    border: 2px dashed var(--accent);
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 650;
    font-size: 13.5px;
    color: var(--accent-text);
    pointer-events: none;
    z-index: 20;
    backdrop-filter: blur(2px);
  }

  .photo-thumb.photo-loading {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted);
    background: var(--bg-hover, rgba(127, 127, 127, 0.12));
  }

  .attachments-tray {
    padding: 7px 10px;
    border-top: 1px solid var(--border);
    background: var(--bg-app);
    display: flex;
    flex-direction: column;
    gap: 7px;
    max-height: 175px;
    overflow-y: auto;
    flex-shrink: 0;
  }

  .attach-status {
    font-size: 12px;
    color: var(--accent-text);
  }

  .attach-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 8px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 12px;
  }

  .photo-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
  }

  .photo-thumb-wrap {
    position: relative;
    width: 66px;
    height: 66px;
    border-radius: var(--radius-sm);
    overflow: hidden;
    border: 1px solid var(--border);
    background: var(--bg-surface);
    flex-shrink: 0;
  }

  .photo-thumb-btn {
    width: 100%;
    height: 100%;
    display: block;
    padding: 0;
  }

  .photo-thumb {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .thumb-remove {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 18px;
    height: 18px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.72);
    color: #ffffff;
    font-size: 13px;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .thumb-remove:hover {
    background: var(--danger);
  }

  .file-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .file-chip {
    display: inline-flex;
    align-items: center;
    max-width: 100%;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    overflow: hidden;
  }

  .file-download {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 8px;
    font-size: 12px;
    min-width: 0;
    color: var(--text-primary);
  }

  .file-download:hover {
    background: var(--bg-hover);
  }

  .file-name {
    max-width: 155px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 550;
  }

  .file-size {
    font-size: 11px;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .file-remove {
    padding: 4px 7px;
    font-size: 14px;
    color: var(--text-muted);
    border-left: 1px solid var(--border);
  }

  .file-remove:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .lightbox-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(10, 12, 18, 0.78);
    backdrop-filter: blur(3px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 14px;
    z-index: 120;
  }

  .lightbox-card {
    max-width: 96vw;
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    overflow: hidden;
    box-shadow: var(--shadow-md);
  }

  .lightbox-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    font-size: 12.5px;
  }

  .lightbox-title {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .lightbox-actions {
    display: flex;
    gap: 6px;
    flex-shrink: 0;
  }

  .lightbox-img-wrap {
    padding: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: auto;
    background: var(--bg-app);
  }

  .lightbox-img {
    max-width: 100%;
    max-height: 76vh;
    object-fit: contain;
    border-radius: 4px;
  }

  .editor-pane.has-tint {
    background: var(--note-bg);
    color: var(--note-fg);
  }

  .editor-pane.has-tint .title-input,
  .editor-pane.has-tint .tag-input,
  .editor-pane.has-tint .wysiwyg-editor {
    background: transparent;
    color: var(--note-fg);
  }

  .editor-pane.has-tint .title-input::placeholder,
  .editor-pane.has-tint .tag-input::placeholder,
  .editor-pane.has-tint .wysiwyg-editor:empty::before {
    color: var(--note-muted);
  }

  .editor-pane.has-tint .head-btn {
    color: var(--note-fg);
  }

  .editor-pane.has-tint .toolbar,
  .editor-pane.has-tint .status-bar,
  .editor-pane.has-tint .rec-bar,
  .editor-pane.has-tint .voice-notes-tray,
  .editor-pane.has-tint .attachments-tray,
  .editor-pane.has-tint .reminder-bar {
    background: var(--bg-subtle);
  }

  .editor-pane.has-tint .voice-note-row,
  .editor-pane.has-tint .rec-btn,
  .editor-pane.has-tint .file-chip,
  .editor-pane.has-tint .rem-chip,
  .editor-pane.has-tint .reminder-input,
  .editor-pane.has-tint .banner-btn {
    background: var(--bg-subtle);
    color: var(--note-fg);
    border-color: var(--note-border);
  }

  .editor-pane.has-tint .rec-btn:hover,
  .editor-pane.has-tint .rem-chip:hover {
    background: var(--bg-hover);
  }

  .editor-pane.has-tint .rec-btn.primary,
  .editor-pane.has-tint .rem-btn.primary {
    background: var(--note-fg);
    color: var(--note-bg);
    border-color: transparent;
  }

  .editor-pane.has-tint .voice-note-row.playing {
    border-color: var(--note-fg);
    background: var(--bg-hover);
  }

  .editor-pane.has-tint .voice-note-row.playing .vn-icon {
    background: var(--note-fg);
    color: var(--note-bg);
  }

  .editor-pane.has-tint .vn-fill {
    background: var(--note-fg);
  }

  .editor-pane.has-tint .vn-meta {
    color: var(--note-muted);
  }

  .editor-pane.has-tint .file-remove {
    color: var(--note-muted);
  }

  .editor-pane.has-tint .file-remove:hover {
    color: var(--note-fg);
    background: var(--bg-hover);
  }

  .palette-btn.has-color {
    color: var(--accent-text);
  }

  .bell-btn.has-reminder {
    color: var(--pin);
  }

  .bell-btn.ringing,
  .active-reminder-pill.ringing {
    animation: gentle-pulse 1s ease-in-out infinite;
    color: var(--danger);
  }

  .reminder-bar {
    padding: 7px 12px 9px;
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
    background: var(--bg-app);
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
  }

  .reminder-top {
    display: flex;
    gap: 6px;
    align-items: center;
  }

  .reminder-input {
    flex: 1;
    min-width: 0;
    height: 30px;
    padding: 0 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 12.5px;
  }

  .rem-btn {
    height: 30px;
    padding: 0 10px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    font-weight: 600;
    background: var(--accent);
    color: #ffffff;
    flex-shrink: 0;
  }

  .rem-btn:hover {
    background: var(--accent-hover);
  }

  .reminder-presets {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .rem-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 550;
    background: var(--bg-surface);
    color: var(--text-secondary);
    border: 1px solid var(--border);
  }

  .rem-chip:hover {
    border-color: var(--accent);
    color: var(--accent-text);
  }

  .rem-chip.danger {
    color: var(--danger);
    border-color: var(--danger);
  }

  .reminder-pill-row {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 14px 4px;
    flex-shrink: 0;
  }

  .active-reminder-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 600;
    background: var(--bg-subtle);
    color: var(--pin);
  }

  .rem-clear-x {
    width: 18px;
    height: 18px;
    border-radius: 999px;
    font-size: 13px;
    color: var(--text-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .rem-clear-x:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }

  @keyframes gentle-pulse {
    0%, 100% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.45;
      transform: scale(1.06);
    }
  }

  .trash-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 12px;
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 12.5px;
    font-weight: 550;
    border-bottom: 1px solid var(--border);
  }

  .trash-banner-actions {
    display: flex;
    gap: 6px;
  }

  .banner-btn {
    padding: 3px 9px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    font-weight: 600;
    background: var(--bg-surface);
    color: var(--text-primary);
    border: 1px solid var(--border);
  }

  .banner-btn.danger {
    background: var(--danger);
    color: #ffffff;
    border-color: transparent;
  }

  .editor-head {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 12px 6px;
    flex-shrink: 0;
  }

  .note-action-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border);
  }

  .title-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .title-input {
    flex: 1;
    width: 100%;
    min-width: 0;
    border: none;
    background: transparent;
    font-size: calc(var(--note-font-size, 16px) + 4px);
    font-weight: 700;
    letter-spacing: -0.015em;
    color: var(--text-primary);
    padding: 2px 2px;
    user-select: text;
  }

  .title-input::placeholder {
    color: var(--text-muted);
    font-weight: 500;
  }

  .title-input:focus {
    outline: none;
  }

  .head-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }

  .head-btn {
    width: 34px;
    height: 34px;
    border-radius: var(--radius-sm);
    color: var(--text-primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 17px;
    transition: background-color 0.14s ease, color 0.14s ease;
  }

  .head-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .head-btn.mic-btn.recording {
    background: var(--danger);
    color: #ffffff;
    animation: gentle-pulse 1s ease-in-out infinite;
  }

  .rec-bar {
    padding: 7px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-app);
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12.5px;
    color: var(--text-primary);
    flex-shrink: 0;
  }

  .rec-bar.error {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .rec-dot {
    width: 9px;
    height: 9px;
    border-radius: 999px;
    background: var(--danger);
    flex-shrink: 0;
    animation: gentle-pulse 0.9s ease-in-out infinite;
  }

  .rec-text {
    flex: 1;
    min-width: 0;
  }

  .rec-level-track {
    width: 68px;
    height: 6px;
    border-radius: 3px;
    background: var(--bg-subtle);
    overflow: hidden;
    flex-shrink: 0;
  }

  .rec-level-fill {
    height: 100%;
    background: var(--danger);
    transition: width 0.08s linear;
  }

  .rec-btn {
    padding: 4px 10px;
    border-radius: 3px;
    font-size: 12px;
    font-weight: 600;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    color: var(--text-primary);
    flex-shrink: 0;
  }

  .rec-btn.primary {
    background: var(--accent);
    border-color: transparent;
    color: #ffffff;
  }

  .voice-notes-tray {
    padding: 6px 12px 8px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-app);
    display: flex;
    flex-direction: column;
    gap: 5px;
    max-height: 150px;
    overflow-y: auto;
    flex-shrink: 0;
  }

  .voice-note-row {
    display: flex;
    align-items: center;
    border-radius: 3px;
    border: 1px solid var(--border);
    background: var(--bg-surface);
    overflow: hidden;
  }

  .voice-note-row.playing {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .voice-note-play {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 7px 10px;
    text-align: left;
    color: var(--text-primary);
  }

  .voice-note-play:hover {
    background: var(--bg-hover);
  }

  .vn-icon {
    width: 28px;
    height: 28px;
    border-radius: 3px;
    background: var(--bg-subtle);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    color: currentColor;
  }

  .voice-note-row.playing .vn-icon {
    background: var(--accent);
    color: #ffffff;
  }

  .vn-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .vn-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .vn-name {
    font-size: 12.5px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .vn-meta {
    font-size: 11px;
    color: var(--text-muted);
    font-family: var(--font-mono);
    flex-shrink: 0;
  }

  .vn-track {
    display: block;
    width: 100%;
    height: 4px;
    border-radius: 3px;
    background: var(--bg-subtle);
    overflow: hidden;
  }

  .vn-fill {
    display: block;
    height: 100%;
    background: var(--accent);
    transition: width 0.12s linear;
  }

  .head-btn.danger:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .head-btn.fmt-toggle-btn.active {
    background: var(--accent-soft);
    color: var(--accent-text);
  }

  .aa-glyph {
    font-size: 16px;
    font-weight: 800;
    letter-spacing: -0.04em;
    line-height: 1;
  }

  .fs-btn {
    font-weight: 800;
    line-height: 1;
  }

  .fs-small {
    font-size: 13px;
  }

  .fs-large {
    font-size: 21px;
  }

  .fs-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .tags-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
    padding: 3px 14px 8px;
    flex-shrink: 0;
  }

  .tag-chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent-text);
    font-size: 11.5px;
    font-weight: 550;
  }

  .tag-remove {
    font-size: 13px;
    line-height: 1;
    opacity: 0.7;
    padding: 0 1px;
  }

  .tag-remove:hover {
    opacity: 1;
  }

  .tag-input {
    border: none;
    background: transparent;
    font-size: 12px;
    color: var(--text-primary);
    width: 82px;
    padding: 2px 4px;
    border-radius: 4px;
    user-select: text;
  }

  .tag-input::placeholder {
    color: var(--text-muted);
  }

  .tag-input:focus {
    background: var(--bg-subtle);
    outline: none;
    width: 110px;
  }

  .toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 10px;
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
    background: var(--bg-app);
    flex-shrink: 0;
    flex-wrap: wrap;
  }

  .fmt-tools {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }

  .fmt-sep {
    width: 1px;
    height: 18px;
    margin: 0 3px;
    background: var(--border-strong);
  }

  .fmt-btn {
    height: 32px;
    min-width: 32px;
    padding: 0 7px;
    border-radius: 6px;
    font-size: 13.5px;
    font-weight: 650;
    color: var(--text-primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background-color 0.12s ease, color 0.12s ease;
  }

  .fmt-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .fmt-btn.active {
    background: var(--accent-soft);
    color: var(--accent-text);
  }

  .fmt-glyph {
    font-size: 15px;
    font-weight: 800;
    line-height: 1;
  }

  .fmt-glyph.italic {
    font-family: Georgia, 'Times New Roman', serif;
    font-style: italic;
    font-weight: 700;
    font-size: 16px;
  }

  .editor-body {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }

  .wysiwyg-editor {
    width: 100%;
    height: 100%;
    padding: 14px 16px;
    overflow-y: auto;
    overflow-x: hidden;
    background: var(--bg-surface);
    color: var(--text-primary);
    font-family: var(--font-sans);
    font-size: var(--note-font-size, 16px);
    line-height: 1.62;
    outline: none;
    user-select: text;
    -webkit-user-select: text;
    cursor: text;
  }

  .wysiwyg-editor:empty::before {
    content: attr(data-placeholder);
    color: var(--text-muted);
    pointer-events: none;
  }

  .status-bar {
    height: 28px;
    padding: 0 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11.5px;
    color: var(--text-muted);
    background: var(--bg-app);
    border-top: 1px solid var(--border);
    flex-shrink: 0;
  }

  .status-left,
  .status-right {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
  }

  .status-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--success);
  }

  .status-dot.saving {
    background: var(--pin);
  }

  .shortcut-pill {
    padding: 0 5px;
    border-radius: 4px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    font-size: 10.5px;
    font-family: var(--font-mono);
    color: var(--text-secondary);
  }

  .ai-dismiss {
    font-size: 16px;
    line-height: 1;
    color: inherit;
    padding: 0 3px;
  }
</style>
