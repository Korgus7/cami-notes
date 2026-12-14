<script lang="ts">
  import { getCustomNoteStyle, hexToHsv, hsvToHex } from '$lib/utils/colors';

  interface Props {
    initialColor: string | null;
    noteTitle: string;
    onApply: (color: string) => void;
    onReset: () => void;
    onClose: () => void;
  }

  let { initialColor, noteTitle, onApply, onReset, onClose }: Props = $props();

  let hue = $state(51);
  let sat = $state(0.98);
  let val = $state(0.99);

  $effect.pre(() => {
    const parsed = hexToHsv(initialColor ?? '#fcd605');
    hue = parsed.h;
    sat = parsed.s;
    val = parsed.v;
  });

  let paletteEl = $state<HTMLDivElement | null>(null);
  let hueEl = $state<HTMLDivElement | null>(null);
  let draggingPalette = false;
  let draggingHue = false;

  const currentHex = $derived(hsvToHex(hue, sat, val));
  const previewStyle = $derived(getCustomNoteStyle(currentHex));

  function updatePaletteFromPoint(clientX: number, clientY: number) {
    if (!paletteEl) return;
    const rect = paletteEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    sat = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    val = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
  }

  function updateHueFromPoint(clientX: number) {
    if (!hueEl) return;
    const rect = hueEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    hue = Math.round(ratio * 359);
  }

  function onPalettePointerDown(e: PointerEvent) {
    e.preventDefault();
    draggingPalette = true;
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    updatePaletteFromPoint(e.clientX, e.clientY);
  }

  function onPalettePointerMove(e: PointerEvent) {
    if (!draggingPalette) return;
    e.preventDefault();
    updatePaletteFromPoint(e.clientX, e.clientY);
  }

  function onPalettePointerUp(e: PointerEvent) {
    if (!draggingPalette) return;
    draggingPalette = false;
    try {
      const target = e.currentTarget as HTMLElement;
      if (target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  }

  function onHuePointerDown(e: PointerEvent) {
    e.preventDefault();
    draggingHue = true;
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    updateHueFromPoint(e.clientX);
  }

  function onHuePointerMove(e: PointerEvent) {
    if (!draggingHue) return;
    e.preventDefault();
    updateHueFromPoint(e.clientX);
  }

  function onHuePointerUp(e: PointerEvent) {
    if (!draggingHue) return;
    draggingHue = false;
    try {
      const target = e.currentTarget as HTMLElement;
      if (target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      onApply(currentHex);
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="cp-backdrop"
  onclick={(e) => {
    if (e.target === e.currentTarget) onClose();
  }}
>
  <div class="cp-dialog" role="dialog" aria-modal="true" aria-label="Výber farby poznámky">
    <div class="cp-preview" style={previewStyle}>
      <span class="cp-preview-title">{noteTitle.trim() || 'Náhľad poznámky'}</span>
      <span class="cp-preview-hex">{currentHex.toUpperCase()}</span>
    </div>

    <div
      bind:this={paletteEl}
      class="cp-sv-palette"
      style="background-color: hsl({hue}, 100%, 50%);"
      onpointerdown={onPalettePointerDown}
      onpointermove={onPalettePointerMove}
      onpointerup={onPalettePointerUp}
      onpointercancel={onPalettePointerUp}
    >
      <div class="cp-sv-white"></div>
      <div class="cp-sv-black"></div>
      <div
        class="cp-sv-thumb"
        style="left: {sat * 100}%; top: {(1 - val) * 100}%;"
      ></div>
    </div>

    <div
      bind:this={hueEl}
      class="cp-hue-bar"
      onpointerdown={onHuePointerDown}
      onpointermove={onHuePointerMove}
      onpointerup={onHuePointerUp}
      onpointercancel={onHuePointerUp}
    >
      <div
        class="cp-hue-thumb"
        style="left: {(hue / 360) * 100}%; background-color: hsl({hue}, 100%, 50%);"
      ></div>
    </div>

    <div class="cp-actions">
      <button type="button" class="cp-btn" onclick={onReset}>
        Bez farby
      </button>
      <div class="cp-actions-right">
        <button type="button" class="cp-btn" onclick={onClose}>
          Zrušiť
        </button>
        <button type="button" class="cp-btn primary" onclick={() => onApply(currentHex)}>
          Použiť
        </button>
      </div>
    </div>
  </div>
</div>

<style>
  .cp-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(8, 12, 22, 0.56);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 14px;
    z-index: 110;
  }

  .cp-dialog {
    width: 100%;
    max-width: 340px;
    padding: 12px;
    border-radius: 3px;
    border: 1px solid #c8cfdd;
    background: #ffffff;
    color: #141824;
    box-shadow: var(--shadow-md);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  :global(:root[data-theme='dark']) .cp-dialog {
    border-color: #394154;
    background: #181b22;
    color: #edf0f7;
  }

  .cp-preview {
    padding: 9px 11px;
    border-radius: 3px;
    background: var(--note-bg);
    color: var(--note-fg);
    border: 1px solid var(--note-border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .cp-preview-title {
    font-size: 13.5px;
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cp-preview-hex {
    font-family: var(--font-mono);
    font-size: 11.5px;
    opacity: 0.78;
    flex-shrink: 0;
  }

  .cp-sv-palette {
    position: relative;
    width: 100%;
    height: 220px;
    border-radius: 3px;
    border: 1px solid var(--border-strong);
    cursor: crosshair;
    touch-action: none;
    user-select: none;
    overflow: hidden;
  }

  .cp-sv-white {
    position: absolute;
    inset: 0;
    background: linear-gradient(to right, #ffffff, rgba(255, 255, 255, 0));
  }

  .cp-sv-black {
    position: absolute;
    inset: 0;
    background: linear-gradient(to top, #000000, rgba(0, 0, 0, 0));
  }

  .cp-sv-thumb {
    position: absolute;
    width: 20px;
    height: 20px;
    border-radius: 3px;
    border: 2.5px solid #ffffff;
    box-shadow: 0 0 0 1.5px rgba(0, 0, 0, 0.5), 0 2px 5px rgba(0, 0, 0, 0.35);
    transform: translate(-50%, -50%);
    pointer-events: none;
  }

  .cp-hue-bar {
    position: relative;
    width: 100%;
    height: 28px;
    border-radius: 3px;
    border: 1px solid var(--border-strong);
    background: linear-gradient(
      to right,
      #ff0000 0%,
      #ffff00 17%,
      #00ff00 33%,
      #00ffff 50%,
      #0000ff 67%,
      #ff00ff 83%,
      #ff0000 100%
    );
    cursor: ew-resize;
    touch-action: none;
    user-select: none;
  }

  .cp-hue-thumb {
    position: absolute;
    top: 50%;
    width: 16px;
    height: 30px;
    border-radius: 3px;
    border: 2.5px solid #ffffff;
    box-shadow: 0 0 0 1.5px rgba(0, 0, 0, 0.45), 0 2px 5px rgba(0, 0, 0, 0.3);
    transform: translate(-50%, -50%);
    pointer-events: none;
  }

  .cp-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 2px;
  }

  .cp-actions-right {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .cp-btn {
    height: 34px;
    padding: 0 12px;
    border-radius: 3px;
    border: 1px solid #c8cfdd;
    background: #eff1f5;
    color: #141824;
    font-size: 13px;
    font-weight: 600;
  }

  .cp-btn:hover {
    background: #e6e9f0;
  }

  :global(:root[data-theme='dark']) .cp-btn {
    border-color: #394154;
    background: #20242e;
    color: #edf0f7;
  }

  :global(:root[data-theme='dark']) .cp-btn:hover {
    background: #282d3a;
  }

  .cp-btn.primary {
    border-color: transparent;
    background: var(--accent);
    color: #ffffff;
    padding: 0 18px;
  }

  .cp-btn.primary:hover {
    background: var(--accent-hover);
  }
</style>
