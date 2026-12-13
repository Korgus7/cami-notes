<script lang="ts">
  import { onMount } from 'svelte';
  import type { Note, NoteAttachment, NoteColor } from '$lib/types';
  import type { AiNoteAction } from '$lib/ai/types';
  import { normalizeTag } from '$lib/storage/notesDb';
  import { countWords, renderMarkdown } from '$lib/utils/markdown';
  import { editorElementToMarkdown, markdownToEditorHtml } from '$lib/utils/wysiwyg';
  import type { VoiceSettings } from '$lib/voice/settings';
  import { startMicRecording, type MicRecordingSession } from '$lib/voice/recorder';
  import {
    preloadWhisperModel,
    subscribeWhisperState,
    transcribeWithLocalWhisper,
    type WhisperProgress
  } from '$lib/voice/whisperClient';
  import { subscribePiperState, type PiperProgress } from '$lib/voice/piperClient';
  import {
    isTtsSupported,
    markdownToSpeechText,
    speakText,
    stopSpeaking
  } from '$lib/voice/tts';
  import {
    downloadAttachment,
    formatFileSize,
    isImageAttachment,
    processFilesToAttachments
  } from '$lib/utils/attachments';
  import { getCustomNoteStyle, normalizeNoteHexColor } from '$lib/utils/colors';
  import {
    formatReminderTime,
    fromDatetimeLocalValue,
    getTomorrowMorningMs,
    playReminderChime,
    toDatetimeLocalValue
  } from '$lib/utils/reminders';
  import { openExternalUrl } from '$lib/tauri/panel';
  import { MAX_FONT_SIZE, MIN_FONT_SIZE } from '$lib/storage/prefs';

  interface Props {
    note: Note;
    isDesktop: boolean;
    fontSize: number;
    voiceSettings: VoiceSettings;
    availableTags: string[];
    saveStatus: 'saved' | 'saving';
    syncBadge: string;
    shortcutHint: string | null;
    aiActive: boolean;
    isRinging: boolean;
    onRunAiAction: (
      action: AiNoteAction,
      customInstruction?: string
    ) => Promise<{ text: string; model: string }>;
    onCreateNoteFromAi: (title: string, content: string) => void;
    onUpdateTitle: (title: string) => void;
    onUpdateContent: (content: string) => void;
    onUpdateTags: (tags: string[]) => void;
    onUpdateColor: (color: NoteColor) => void;
    onUpdateAttachments: (attachments: NoteAttachment[]) => void;
    onUpdateReminder: (reminderAt: number | null) => void;
    onChangeFontSize: (next: number) => void;
    onTogglePin: () => void;
    onToggleSecret: () => void;
    onDelete: () => void;
    onRestore: () => void;
    onPermanentDelete: () => void;
  }

  let {
    note,
    isDesktop,
    fontSize,
    voiceSettings,
    availableTags,
    saveStatus,
    syncBadge,
    shortcutHint,
    aiActive,
    isRinging,
    onRunAiAction,
    onCreateNoteFromAi,
    onUpdateTitle,
    onUpdateContent,
    onUpdateTags,
    onUpdateColor,
    onUpdateAttachments,
    onUpdateReminder,
    onChangeFontSize,
    onTogglePin,
    onToggleSecret,
    onDelete,
    onRestore,
    onPermanentDelete
  }: Props = $props();

  let tagDraft = $state('');
  let editorEl = $state<HTMLDivElement | null>(null);
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let colorInputEl = $state<HTMLInputElement | null>(null);
  let attachBusy = $state(false);
  let attachError = $state<string | null>(null);
  let dragActive = $state(false);
  let lightboxAttachment = $state<NoteAttachment | null>(null);
  let showReminderPicker = $state(false);
  let reminderDraft = $state('');

  // Active formatting states for toolbar highlight
  let fmtActive = $state({
    heading: false,
    bold: false,
    italic: false,
    bullet: false,
    checklist: false
  });

  // Voice dictation (local Whisper) & read-aloud (TTS) state
  let micSession: MicRecordingSession | null = null;
  let dictationSessionId = 0;
  let transcriptionQueue: Promise<void> = Promise.resolve();
  let isRecording = $state(false);
  let recSeconds = $state(0);
  let recLevel = $state(0);
  let pendingChunks = $state(0);
  const isTranscribing = $derived(pendingChunks > 0);
  let whisperProgress = $state<WhisperProgress>({ phase: 'idle', model: null, progress: 0 });
  let piperProgress = $state<PiperProgress>({
    phase: 'idle',
    voiceId: null,
    progress: 0,
    cachedVoices: {}
  });
  let voiceError = $state<string | null>(null);
  let isSpeaking = $state(false);
  let isSpeechLoading = $state(false);

  onMount(() => {
    const unsubWhisper = subscribeWhisperState((s) => {
      whisperProgress = s;
    });
    const unsubPiper = subscribePiperState((s) => {
      piperProgress = s;
    });
    return () => {
      unsubWhisper();
      unsubPiper();
      dictationSessionId += 1;
      if (micSession) {
        micSession.cancel();
        micSession = null;
      }
      stopSpeaking();
    };
  });

  function formatRecTime(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  function cleanWhisperText(raw: string): string {
    return raw
      .replace(/\[(?:BLANK_AUDIO|MUSIC|SILENCE|NOISE|APPLAUSE|LAUGHTER|INAUDIBLE)\]/gi, ' ')
      .replace(/\((?:ticho|hudba|šum|potlesk|smiech|music|silence|applause|blank audio)\)/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function insertTranscribedText(text: string) {
    if (!text || note.deleted) return;
    if (ensureEditorFocused()) {
      const existing = (editorEl?.textContent ?? '').trim();
      const prefix = existing && !existing.endsWith(' ') && !existing.endsWith('\n') ? ' ' : '';
      document.execCommand('insertText', false, prefix + text);
      syncFromEditor();
    }
  }

  function enqueueAudioChunk(audio16k: Float32Array, sessionId: number) {
    if (audio16k.length < 3200 || sessionId !== dictationSessionId) return;
    pendingChunks += 1;
    const model = voiceSettings.model;
    const language = voiceSettings.language;

    transcriptionQueue = transcriptionQueue.then(async () => {
      try {
        if (sessionId !== dictationSessionId) return;
        const raw = await transcribeWithLocalWhisper(audio16k, model, language);
        if (sessionId !== dictationSessionId) return;
        const text = cleanWhisperText(raw);
        if (text) {
          insertTranscribedText(text);
        }
      } catch (err) {
        if (sessionId === dictationSessionId) {
          voiceError =
            err instanceof Error ? err.message : 'Prepis hlasu lokálnym Whisperom zlyhal.';
        }
      } finally {
        pendingChunks = Math.max(0, pendingChunks - 1);
      }
    });
  }

  async function handleToggleDictation() {
    if (note.deleted) return;
    if (!isRecording && isTranscribing) return;
    voiceError = null;

    if (isRecording && micSession) {
      const session = micSession;
      const activeSessionId = dictationSessionId;
      micSession = null;
      isRecording = false;
      recLevel = 0;
      try {
        const audio = await session.stop();
        if (audio.length >= 3200) {
          enqueueAudioChunk(audio, activeSessionId);
        }
      } catch (err) {
        voiceError =
          err instanceof Error ? err.message : 'Prepis hlasu lokálnym Whisperom zlyhal.';
      }
      return;
    }

    stopSpeaking();
    isSpeaking = false;
    isSpeechLoading = false;
    recSeconds = 0;
    recLevel = 0;
    const sessionId = ++dictationSessionId;
    ensureEditorFocused();

    // Start loading/downloading the local Whisper model immediately while the user speaks
    void preloadWhisperModel(voiceSettings.model).catch(() => {});

    try {
      micSession = await startMicRecording({
        onLevel: (lvl) => {
          if (sessionId === dictationSessionId) recLevel = lvl;
        },
        onSeconds: (sec) => {
          if (sessionId === dictationSessionId) recSeconds = sec;
        },
        onSegment: (audio16k) => {
          enqueueAudioChunk(audio16k, sessionId);
        },
        onAutoStop: () => {
          if (sessionId === dictationSessionId) {
            micSession = null;
            isRecording = false;
            recLevel = 0;
          }
        }
      });
      isRecording = true;
    } catch (err) {
      voiceError = err instanceof Error ? err.message : 'Nepodarilo sa zapnúť mikrofón.';
    }
  }

  function handleCancelDictation() {
    dictationSessionId += 1;
    if (micSession) {
      micSession.cancel();
      micSession = null;
    }
    isRecording = false;
    recSeconds = 0;
    recLevel = 0;
    pendingChunks = 0;
  }

  function handleToggleSpeak() {
    voiceError = null;
    if (isSpeaking) {
      stopSpeaking();
      isSpeaking = false;
      isSpeechLoading = false;
      return;
    }

    // If user selected text inside the editor, read only the selection; otherwise read the whole note
    let textToRead = '';
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorEl && editorEl.contains(sel.anchorNode)) {
      textToRead = sel.toString().trim();
    }
    if (!textToRead) {
      textToRead = markdownToSpeechText(note.title, note.content);
    }

    speakText(textToRead, voiceSettings, {
      isSecret: Boolean(note.secret),
      onStart: () => (isSpeaking = true),
      onLoadingChange: (loading) => (isSpeechLoading = loading),
      onEnd: () => {
        isSpeaking = false;
        isSpeechLoading = false;
      },
      onError: (msg) => {
        isSpeaking = false;
        isSpeechLoading = false;
        voiceError = msg;
      }
    });
  }

  // Track last markdown emitted by our own contenteditable so $effect never resets caret while typing
  let lastSyncedMd = '';
  let lastSyncedNoteId = '';

  const attachments = $derived(note.attachments ?? []);
  const imageAttachments = $derived(attachments.filter(isImageAttachment));
  const fileAttachments = $derived(attachments.filter((a) => !isImageAttachment(a)));

  const activeHexColor = $derived(normalizeNoteHexColor(note.color));
  const customNoteStyle = $derived(getCustomNoteStyle(note.color));

  // Optional AI note action state (only used when aiActive === true)
  let aiLoading = $state(false);
  let aiActionLabel = $state('');
  let aiResult = $state<{ text: string; model: string; action: AiNoteAction } | null>(null);
  let aiError = $state<string | null>(null);
  let showCustomPrompt = $state(false);
  let customPrompt = $state('');
  let previousContentForUndo = $state<string | null>(null);
  let aiCopied = $state(false);
  let lastNoteId = $state('');

  $effect(() => {
    if (note.id !== lastNoteId) {
      lastNoteId = note.id;
      aiResult = null;
      aiError = null;
      showCustomPrompt = false;
      showReminderPicker = false;
      attachError = null;
      lightboxAttachment = null;
      previousContentForUndo = null;
      voiceError = null;
      handleCancelDictation();
      stopSpeaking();
      isSpeaking = false;
      isSpeechLoading = false;
    }
  });

  $effect(() => {
    const el = editorEl;
    const content = note.content;
    const id = note.id;
    if (!el) return;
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
    refreshFormatState();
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
    if (!editorEl) return;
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
    onUpdateAttachments(attachments.filter((a) => a.id !== id));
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

  function handleDragOver(e: DragEvent) {
    if (note.deleted) return;
    if (e.dataTransfer?.types.includes('Files')) {
      e.preventDefault();
      dragActive = true;
    }
  }

  function handleDragLeave(e: DragEvent) {
    if (e.currentTarget === e.target) {
      dragActive = false;
    }
  }

  function handleDrop(e: DragEvent) {
    dragActive = false;
    if (note.deleted) return;
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      e.preventDefault();
      void addFiles(e.dataTransfer.files);
    }
  }

  async function triggerAiAction(action: AiNoteAction, customText?: string) {
    if (!aiActive || aiLoading || note.deleted) return;
    const labels: Record<AiNoteAction, string> = {
      summarize: 'Zhrnutie',
      rewrite: 'Prepis',
      expand: 'Doplnenie',
      custom: 'AI odpoveď'
    };
    aiLoading = true;
    aiActionLabel = labels[action];
    aiError = null;
    aiResult = null;
    try {
      const res = await onRunAiAction(action, customText);
      aiResult = { text: res.text, model: res.model, action };
      showCustomPrompt = false;
    } catch (err) {
      aiError = err instanceof Error ? err.message : String(err);
    } finally {
      aiLoading = false;
    }
  }

  function applyAiAppend() {
    if (!aiResult) return;
    previousContentForUndo = note.content;
    const sep = note.content.trim() ? '\n\n---\n\n' : '';
    onUpdateContent(note.content + sep + aiResult.text);
    aiResult = null;
  }

  function applyAiReplace() {
    if (!aiResult) return;
    previousContentForUndo = note.content;
    onUpdateContent(aiResult.text);
    aiResult = null;
  }

  function undoAiApply() {
    if (previousContentForUndo === null) return;
    onUpdateContent(previousContentForUndo);
    previousContentForUndo = null;
  }

  async function copyAiResult() {
    if (!aiResult) return;
    try {
      await navigator.clipboard.writeText(aiResult.text);
      aiCopied = true;
      setTimeout(() => (aiCopied = false), 2000);
    } catch {
      // ignore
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

  function handleAiPreviewClick(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest('a');
    if (anchor && anchor.href) {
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
  <input
    bind:this={colorInputEl}
    type="color"
    class="sr-file-input"
    value={activeHexColor ?? '#fef3c7'}
    oninput={(e) => onUpdateColor(e.currentTarget.value)}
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
            class:transcribing={!isRecording && isTranscribing}
            disabled={!isRecording && isTranscribing}
            onmousedown={(e) => e.preventDefault()}
            onclick={() => void handleToggleDictation()}
            title={isRecording
              ? 'Zastaviť diktovanie (prepis prebieha automaticky pri pauze)'
              : 'Diktovať hlasom s automatickým prepisom (lokálny Whisper)'}
            aria-label={isRecording ? 'Zastaviť diktovanie' : 'Diktovať hlasom'}
          >
            {#if isRecording}
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <rect x="6" y="6" width="12" height="12" rx="2.5" />
              </svg>
            {:else}
              <svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor">
                <path d="M12 2a3.5 3.5 0 0 0-3.5 3.5v6a3.5 3.5 0 1 0 7 0v-6A3.5 3.5 0 0 0 12 2Z" />
                <path d="M6.5 11.5a1 1 0 1 0-2 0 7.5 7.5 0 0 0 6.5 7.43V21H8.5a1 1 0 1 0 0 2h7a1 1 0 1 0 0-2H13v-2.07a7.5 7.5 0 0 0 6.5-7.43 1 1 0 1 0-2 0 5.5 5.5 0 1 1-11 0Z" />
              </svg>
            {/if}
          </button>
          {#if isTtsSupported()}
            <button
              type="button"
              class="head-btn speak-btn"
              class:speaking={isSpeaking}
              onmousedown={(e) => e.preventDefault()}
              onclick={handleToggleSpeak}
              title={isSpeaking
                ? 'Zastaviť čítanie nahlas'
                : 'Prečítať poznámku (alebo označený text) nahlas'}
              aria-label={isSpeaking ? 'Zastaviť čítanie' : 'Prečítať nahlas'}
            >
              {#if isSpeaking}
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                  <rect x="6" y="6" width="12" height="12" rx="2.5" />
                </svg>
              {:else}
                <svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor">
                  <path d="M11 4.7a1 1 0 0 0-1.64-.77L5.3 7.5H3a1.5 1.5 0 0 0-1.5 1.5v6A1.5 1.5 0 0 0 3 16.5h2.3l4.06 3.57A1 1 0 0 0 11 19.3V4.7Z" />
                  <path d="M14.7 8.4a1 1 0 0 1 1.4 0 5.1 5.1 0 0 1 0 7.2 1 1 0 1 1-1.4-1.42 3.1 3.1 0 0 0 0-4.36 1 1 0 0 1 0-1.42Zm3-2.9a1 1 0 0 1 1.4 0 9.1 9.1 0 0 1 0 13 1 1 0 0 1-1.4-1.42 7.1 7.1 0 0 0 0-10.16 1 1 0 0 1 0-1.42Z" />
                </svg>
              {/if}
            </button>
          {/if}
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
            onclick={() => colorInputEl?.click()}
            title="Vybrať vlastnú farbu pozadia poznámky"
            aria-label="Farba poznámky"
          >
            <svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor">
              <path fill-rule="evenodd" clip-rule="evenodd" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10c1.38 0 2.5-1.12 2.5-2.5 0-.64-.24-1.23-.64-1.67-.38-.42-.61-.96-.61-1.58 0-1.24 1.01-2.25 2.25-2.25h2.25c2.9 0 5.25-2.35 5.25-5.25C23 5.24 17.97 2 12 2ZM6.75 11.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm3.25-4a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm4.75 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm3.5 4a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z" />
            </svg>
          </button>
          {#if activeHexColor}
            <button
              type="button"
              class="head-btn reset-color-btn"
              onclick={() => onUpdateColor('default')}
              title="Zrušiť farbu pozadia"
              aria-label="Zrušiť farbu"
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path d="M3 3v5h5" />
              </svg>
            </button>
          {/if}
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
          <button
            type="button"
            class="head-btn"
            class:pinned={note.pinned}
            onclick={onTogglePin}
            title={note.pinned ? 'Odopnúť poznámku' : 'Pripnúť navrch'}
            aria-label={note.pinned ? 'Odopnúť poznámku' : 'Pripnúť navrch'}
          >
            <svg viewBox="0 0 24 24" width="21" height="21" fill={note.pinned ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="12 2.5 15.1 8.6 21.8 9.6 16.9 14.3 18.1 21 12 17.8 5.9 21 7.1 14.3 2.2 9.6 8.9 8.6 12 2.5" />
            </svg>
          </button>
          <button
            type="button"
            class="head-btn secret-btn"
            class:is-secret={Boolean(note.secret)}
            onclick={onToggleSecret}
            title={note.secret
              ? 'Tajná poznámka (AI nemá prístup) — klikni pre vypnutie'
              : 'Označiť ako Tajnú (AI k tejto poznámke nebude mať prístup)'}
            aria-label={note.secret ? 'Vypnúť režim Tajné' : 'Označiť ako Tajné'}
          >
            {#if note.secret}
              <svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor">
                <path fill-rule="evenodd" clip-rule="evenodd" d="M7 10V7.5a5 5 0 0 1 10 0V10h1.5A2.5 2.5 0 0 1 21 12.5v7A2.5 2.5 0 0 1 18.5 22h-13A2.5 2.5 0 0 1 3 19.5v-7A2.5 2.5 0 0 1 5.5 10H7Zm2.2 0h5.6V7.5a2.8 2.8 0 1 0-5.6 0V10Zm2.8 4a1.5 1.5 0 0 0-.9 2.7V18a.9.9 0 1 0 1.8 0v-1.3A1.5 1.5 0 0 0 12 14Z" />
              </svg>
            {:else}
              <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <rect x="4" y="11" width="16" height="10" rx="2.2" />
                <path d="M8 11V7.5a4 4 0 0 1 7.6-1.7" />
              </svg>
            {/if}
          </button>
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

      <div class="font-size-bar" title="Veľkosť písma v poznámke">
        <button
          type="button"
          class="head-btn fs-btn fs-small"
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
          class="head-btn fs-btn fs-large"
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

    <input
      type="text"
      class="title-input"
      placeholder="Názov poznámky…"
      value={note.title}
      disabled={note.deleted}
      oninput={(e) => onUpdateTitle(e.currentTarget.value)}
    />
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

  {#if note.secret && !note.deleted}
    <div class="secret-pill-row">
      <span class="secret-pill">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true">
          <path fill-rule="evenodd" clip-rule="evenodd" d="M7 10V7.5a5 5 0 0 1 10 0V10h1.5A2.5 2.5 0 0 1 21 12.5v7A2.5 2.5 0 0 1 18.5 22h-13A2.5 2.5 0 0 1 3 19.5v-7A2.5 2.5 0 0 1 5.5 10H7Zm2.2 0h5.6V7.5a2.8 2.8 0 1 0-5.6 0V10Z" />
        </svg>
        <span>Tajná poznámka · AI k nej nemá prístup</span>
      </span>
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

  {#if !note.deleted}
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
          class="fmt-btn"
          onmousedown={(e) => e.preventDefault()}
          onclick={handleUndo}
          title="Späť (Ctrl+Z)"
          aria-label="Späť"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
            <path d="M9 14 4 9l5-5" />
            <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
          </svg>
        </button>
        <button
          type="button"
          class="fmt-btn"
          onmousedown={(e) => e.preventDefault()}
          onclick={handleRedo}
          title="Znova (Ctrl+Y)"
          aria-label="Znova"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
            <path d="m15 14 5-5-5-5" />
            <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
          </svg>
        </button>
      </div>
    </div>
  {/if}

  {#if isRecording || isTranscribing || (isSpeaking && (isSpeechLoading || piperProgress.phase === 'downloading' || piperProgress.phase === 'synthesizing')) || voiceError}
    <div class="voice-bar" class:error={Boolean(voiceError)}>
      {#if isRecording}
        <span class="rec-dot"></span>
        <span class="voice-text">
          {#if whisperProgress.phase === 'downloading'}
            Počúvam · sťahujem model <strong>{whisperProgress.progress} %</strong>
          {:else if isTranscribing}
            Počúvam · prepisujem… <strong>{formatRecTime(recSeconds)}</strong>
          {:else}
            Počúvam (auto-prepis)… <strong>{formatRecTime(recSeconds)}</strong>
          {/if}
        </span>
        <div class="level-track" aria-hidden="true">
          <div class="level-fill" style="width: {Math.max(8, Math.round(recLevel * 100))}%"></div>
        </div>
        <button
          type="button"
          class="voice-btn primary"
          onclick={() => void handleToggleDictation()}
        >
          Stop
        </button>
        <button type="button" class="voice-btn" onclick={handleCancelDictation}>
          Zrušiť
        </button>
      {:else if isTranscribing}
        <span class="voice-text">
          {#if whisperProgress.phase === 'downloading'}
            Sťahujem lokálny Whisper model… <strong>{whisperProgress.progress} %</strong>
          {:else}
            Dokončujem prepis (Whisper)…
          {/if}
        </span>
        {#if whisperProgress.phase === 'downloading'}
          <div class="level-track">
            <div class="level-fill accent" style="width: {whisperProgress.progress}%"></div>
          </div>
        {/if}
      {:else if isSpeaking && (isSpeechLoading || piperProgress.phase === 'downloading' || piperProgress.phase === 'synthesizing')}
        <span class="voice-text">
          {#if piperProgress.phase === 'downloading'}
            Sťahujem lokálny hlas (Piper)… <strong>{piperProgress.progress} %</strong>
          {:else if isSpeechLoading}
            Generujem hlas (ElevenLabs)…
          {:else}
            Pripravujem prirodzený hlas (Piper)…
          {/if}
        </span>
        {#if piperProgress.phase === 'downloading'}
          <div class="level-track">
            <div class="level-fill accent" style="width: {piperProgress.progress}%"></div>
          </div>
        {/if}
        <button type="button" class="voice-btn" onclick={handleToggleSpeak}>
          Stop
        </button>
      {:else if voiceError}
        <span class="voice-text">{voiceError}</span>
        <button type="button" class="ai-dismiss" onclick={() => (voiceError = null)}>×</button>
      {/if}
    </div>
  {/if}

  {#if aiActive && !note.deleted && !note.secret}
    <div class="ai-bar">
      <div class="ai-actions-row">
        <span class="ai-label">✦ AI</span>
        <button
          type="button"
          class="ai-chip"
          disabled={aiLoading}
          onclick={() => void triggerAiAction('summarize')}
        >
          Zhrnúť
        </button>
        <button
          type="button"
          class="ai-chip"
          disabled={aiLoading}
          onclick={() => void triggerAiAction('rewrite')}
        >
          Prepísať
        </button>
        <button
          type="button"
          class="ai-chip"
          disabled={aiLoading}
          onclick={() => void triggerAiAction('expand')}
        >
          Doplniť
        </button>
        <button
          type="button"
          class="ai-chip"
          class:active={showCustomPrompt}
          disabled={aiLoading}
          onclick={() => (showCustomPrompt = !showCustomPrompt)}
        >
          Vlastný…
        </button>
        {#if previousContentForUndo !== null}
          <button type="button" class="ai-undo-btn" onclick={undoAiApply}>
            ↺ Späť pred AI
          </button>
        {/if}
      </div>

      {#if showCustomPrompt}
        <form
          class="ai-custom-form"
          onsubmit={(e) => {
            e.preventDefault();
            if (customPrompt.trim()) {
              void triggerAiAction('custom', customPrompt.trim());
            }
          }}
        >
          <input
            type="text"
            class="ai-custom-input"
            placeholder="Napr. prelož do angličtiny, vytvor checklist…"
            bind:value={customPrompt}
            disabled={aiLoading}
          />
          <button type="submit" class="ai-run-btn" disabled={aiLoading || !customPrompt.trim()}>
            Spustiť
          </button>
        </form>
      {/if}

      {#if aiLoading}
        <div class="ai-status">✦ {aiActionLabel} prebieha…</div>
      {/if}

      {#if aiError}
        <div class="ai-error" role="alert">
          <span>{aiError}</span>
          <button type="button" class="ai-dismiss" onclick={() => (aiError = null)}>×</button>
        </div>
      {/if}

      {#if aiResult}
        <div class="ai-result-card">
          <div class="ai-result-head">
            <span>✦ {aiActionLabel} <small>({aiResult.model})</small></span>
            <button type="button" class="ai-dismiss" onclick={() => (aiResult = null)}>×</button>
          </div>
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="ai-result-body markdown-body" onclick={handleAiPreviewClick}>
            {@html renderMarkdown(aiResult.text)}
          </div>
          <div class="ai-result-actions">
            <button type="button" class="ai-res-btn primary" onclick={applyAiAppend}>
              Vložiť pod text
            </button>
            <button type="button" class="ai-res-btn" onclick={applyAiReplace}>
              Nahradiť
            </button>
            <button
              type="button"
              class="ai-res-btn"
              onclick={() => {
                if (!aiResult) return;
                const title = `${note.title.trim() || 'Poznámka'} (${aiActionLabel})`;
                onCreateNoteFromAi(title, aiResult.text);
                aiResult = null;
              }}
            >
              Nová poznámka
            </button>
            <button type="button" class="ai-res-btn" onclick={copyAiResult}>
              {aiCopied ? 'Skopírované ✓' : 'Kopírovať'}
            </button>
          </div>
        </div>
      {/if}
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
      spellcheck="true"
      oninput={syncFromEditor}
      onkeyup={refreshFormatState}
      onmouseup={refreshFormatState}
      onfocus={refreshFormatState}
      onkeydown={handleEditorKeydown}
      onpaste={handleEditorPaste}
      onclick={handleEditorClick}
    ></div>
  </div>

  {#if attachBusy || attachError || attachments.length > 0}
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
                onclick={() => (lightboxAttachment = img)}
                title="{img.name} ({formatFileSize(img.size)}) – klikni pre zväčšenie"
              >
                <img src={img.dataUrl} alt={img.name} class="photo-thumb" loading="lazy" />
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
                onclick={() => downloadAttachment(file)}
                title="Stiahnuť {file.name}"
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
              onclick={() => lightboxAttachment && downloadAttachment(lightboxAttachment)}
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
          <img src={lightboxAttachment.dataUrl} alt={lightboxAttachment.name} class="lightbox-img" />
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
          <img src={img.dataUrl} alt={img.name} class="print-photo" />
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
  .editor-pane.has-tint .voice-bar,
  .editor-pane.has-tint .attachments-tray,
  .editor-pane.has-tint .reminder-bar {
    background: var(--bg-subtle);
  }

  .palette-btn.has-color {
    color: var(--accent-text);
  }

  .reset-color-btn {
    font-size: 13px;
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

  .title-input {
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

  .head-btn.pinned {
    color: var(--pin);
  }

  .head-btn.secret-btn.is-secret {
    color: var(--accent-text);
    background: var(--accent-soft);
  }

  .head-btn.mic-btn.recording {
    background: var(--danger);
    color: #ffffff;
    animation: gentle-pulse 1s ease-in-out infinite;
  }

  .head-btn.mic-btn.transcribing {
    color: var(--accent-text);
    background: var(--accent-soft);
    cursor: wait;
  }

  .head-btn.speak-btn.speaking {
    background: var(--accent);
    color: #ffffff;
  }

  .voice-bar {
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

  .voice-bar.error {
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

  .voice-text {
    flex: 1;
    min-width: 0;
  }

  .level-track {
    width: 68px;
    height: 6px;
    border-radius: 999px;
    background: var(--bg-subtle);
    overflow: hidden;
    flex-shrink: 0;
  }

  .level-fill {
    height: 100%;
    background: var(--danger);
    transition: width 0.08s linear;
  }

  .level-fill.accent {
    background: var(--accent);
  }

  .voice-btn {
    padding: 4px 9px;
    border-radius: 5px;
    font-size: 12px;
    font-weight: 600;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    color: var(--text-primary);
    flex-shrink: 0;
  }

  .voice-btn.primary {
    background: var(--accent);
    border-color: transparent;
    color: #ffffff;
  }

  .secret-pill-row {
    padding: 0 12px 4px;
    flex-shrink: 0;
  }

  .secret-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 600;
    background: var(--accent-soft);
    color: var(--accent-text);
  }

  .head-btn.danger:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .font-size-bar {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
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

  /* Optional AI bar (rendered only when AI is enabled with a saved key) */
  .ai-bar {
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-app);
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
  }

  .ai-actions-row {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }

  .ai-label {
    font-size: 11.5px;
    font-weight: 700;
    color: var(--accent-text);
    margin-right: 2px;
  }

  .ai-chip {
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 550;
    background: var(--bg-surface);
    color: var(--text-secondary);
    border: 1px solid var(--border);
  }

  .ai-chip:hover:not(:disabled),
  .ai-chip.active {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent-text);
  }

  .ai-chip:disabled {
    opacity: 0.5;
    cursor: wait;
  }

  .ai-undo-btn {
    margin-left: auto;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--pin);
  }

  .ai-undo-btn:hover {
    text-decoration: underline;
  }

  .ai-custom-form {
    display: flex;
    gap: 5px;
  }

  .ai-custom-input {
    flex: 1;
    min-width: 0;
    height: 30px;
    padding: 0 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    font-size: 12.5px;
    user-select: text;
  }

  .ai-custom-input:focus {
    border-color: var(--accent);
    outline: none;
  }

  .ai-run-btn {
    height: 30px;
    padding: 0 10px;
    border-radius: var(--radius-sm);
    background: var(--accent);
    color: #ffffff;
    font-size: 12px;
    font-weight: 600;
  }

  .ai-run-btn:disabled {
    opacity: 0.5;
  }

  .ai-status {
    font-size: 12px;
    color: var(--accent-text);
  }

  .ai-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 12px;
  }

  .ai-result-card {
    border-radius: var(--radius-sm);
    border: 1px solid var(--accent);
    background: var(--bg-surface);
    overflow: hidden;
  }

  .ai-result-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 5px 9px;
    background: var(--accent-soft);
    color: var(--accent-text);
    font-size: 12px;
    font-weight: 600;
  }

  .ai-result-head small {
    font-family: var(--font-mono);
    font-weight: 400;
    opacity: 0.85;
  }

  .ai-dismiss {
    font-size: 16px;
    line-height: 1;
    color: inherit;
    padding: 0 3px;
  }

  .ai-result-body {
    max-height: 180px;
    overflow-y: auto;
    padding: 8px 10px;
    font-size: 13px;
  }

  .ai-result-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    padding: 6px 8px;
    border-top: 1px solid var(--border);
    background: var(--bg-app);
  }

  .ai-res-btn {
    padding: 4px 8px;
    border-radius: 5px;
    font-size: 11.5px;
    font-weight: 600;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    color: var(--text-primary);
  }

  .ai-res-btn:hover {
    background: var(--bg-hover);
  }

  .ai-res-btn.primary {
    background: var(--accent);
    border-color: transparent;
    color: #ffffff;
  }

  .ai-res-btn.primary:hover {
    background: var(--accent-hover);
  }
</style>
