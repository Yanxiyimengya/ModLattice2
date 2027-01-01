import { onBeforeUnmount, watch, type Ref } from 'vue';

// Electron 44 supports native text control ranges. Keep the textarea as the
// only editable / accessible copy, even while the recognizer revises a phrase.
type ValueRange = AbstractRange & { disconnect(): void };
type Field = HTMLTextAreaElement & { createValueRange(start: number, end: number): ValueRange };
type Stroke = { start: number; end: number; range: ValueRange; animation: Animation };
const slots = 8;
const key = (i: number) => 'ml-ink-' + i;
let registered = false;
let dynamicsRegistered = false;

export function useInputInk(
  area: Ref<HTMLTextAreaElement | undefined>,
  input: Readonly<Ref<string>>,
  active: () => boolean
) {
  if (!('createValueRange' in HTMLTextAreaElement.prototype) || !CSS.highlights || !CSS.registerProperty)
    return;
  if (!registered) {
    try {
      for (let i = 0; i < slots; i++)
        CSS.registerProperty({ name: '--' + key(i), syntax: '<color>', inherits: true, initialValue: 'black' });
      registered = true;
    } catch {
      return; // Color registration must never prevent composing or sending.
    }
  }
  const reduce = matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)');
  const chars = new Intl.Segmenter();
  const strokes = new Map<number, Stroke>();
  let previous = input.value;
  let frame = 0;
  let cursor = 0;

  function remove(i: number) {
    const stroke = strokes.get(i);
    if (!stroke) return;
    stroke.animation.onfinish = null;
    stroke.animation.cancel();
    const layer = CSS.highlights.get(key(i));
    layer?.delete(stroke.range);
    if (!layer?.size) CSS.highlights.delete(key(i));
    stroke.range.disconnect();
    strokes.delete(i);
  }
  function clear() {
    cancelAnimationFrame(frame);
    for (const i of strokes.keys()) remove(i);
    previous = input.value;
  }
  function add(field: Field, start: number, end: number, delay: number) {
    const i = cursor++ % slots;
    remove(i);
    const range = field.createValueRange(start, end);
    const layer = CSS.highlights.get(key(i)) ?? new Highlight();
    layer.add(range);
    CSS.highlights.set(key(i), layer);
    const animation = field.animate(
      { ['--' + key(i)]: ['var(--ml-ink-blue)', 'var(--l-text)'] },
      { duration: 480, delay: delay + 55, easing: 'ease-in-out', fill: 'both' }
    );
    strokes.set(i, { start, end, range, animation });
    animation.onfinish = () => {
      if (strokes.get(i)?.animation === animation) remove(i);
    };
  }
  function paint() {
    const field = area.value as Field | undefined;
    const text = input.value;
    if (!field || !text || field.value !== text || reduce.matches || !active()) return clear();
    let start = 0;
    let end = text.length;
    let oldEnd = previous.length;
    // Repeated characters are ambiguous in a plain prefix comparison.
    // The insertion point disambiguates native edits in the middle.
    const limit =
      !field.readOnly && field.selectionStart === field.selectionEnd
        ? Math.min(oldEnd, field.selectionEnd - Math.max(0, end - oldEnd))
        : oldEnd;
    while (start < limit && start < end && previous[start] === text[start]) start++;
    while (end > start && oldEnd > start && text[end - 1] === previous[oldEnd - 1]) {
      end--;
      oldEnd--;
    }
    previous = text;
    // Setting .value can collapse all ranges. Preserve the elapsed fade of
    // unchanged runs when typing quickly or when a partial is corrected.
    for (const [i, stroke] of strokes) {
      if (stroke.start >= oldEnd) {
        stroke.start += end - oldEnd;
        stroke.end += end - oldEnd;
      } else if (stroke.end > start) {
        remove(i);
        continue;
      }
      const layer = CSS.highlights.get(key(i));
      if (!layer) {
        remove(i);
        continue;
      }
      layer.delete(stroke.range);
      stroke.range.disconnect();
      stroke.range = field.createValueRange(stroke.start, stroke.end);
      layer.add(stroke.range);
    }
    if (start === end || !text.slice(start, end).trim()) return;
    // At most six groups per update, regardless of paste / dictation length.
    // Keep emoji, combining marks and CJK graphemes together.
    const segments = chars.segment(text);
    start = segments.containing(start)!.index;
    const last = segments.containing(end - 1)!;
    end = last.index + last.segment.length;
    const step = Math.ceil((end - start) / 6);
    for (let n = 0; start < end; n++) {
      const tail = segments.containing(Math.min(start + step, end) - 1)!;
      const to = tail.index + tail.segment.length;
      add(field, start, to, n * 36);
      start = to;
    }
  }

  // Vue commits IME input only at compositionend. Coalesce the provisional
  // value clearing and final draft update before the next paint.
  watch(
    [input, active],
    () => {
      if (!active() || reduce.matches) return clear();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(paint);
    },
    { flush: 'post' }
  );
  function motionChanged() {
    if (reduce.matches) clear();
  }
  reduce.addEventListener('change', motionChanged);
  onBeforeUnmount(() => {
    reduce.removeEventListener('change', motionChanged);
    clear();
  });
}

// GPU-composited caret halo, rim light, cadence rail and zero-allocation voxel
// micro-sparks. Runs zero background loops at rest.
export function useComposerDynamics(
  area: Ref<HTMLTextAreaElement | undefined>,
  box: Ref<HTMLElement | undefined>,
  sparkHost: Ref<HTMLElement | undefined>,
  input: Readonly<Ref<string>>,
  active: () => boolean
) {
  if (typeof CSS !== 'undefined' && CSS.registerProperty && !dynamicsRegistered) {
    try {
      CSS.registerProperty({ name: '--ml-typing', syntax: '<number>', inherits: true, initialValue: '0' });
      CSS.registerProperty({ name: '--ml-send-pulse', syntax: '<number>', inherits: true, initialValue: '0' });
      dynamicsRegistered = true;
    } catch {
      // Property may already exist after HMR; safe to continue.
    }
  }

  const reduce = matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)');
  let mirror: HTMLDivElement | undefined;
  let marker: HTMLSpanElement | undefined;
  let cachedWidth = 0;
  let raf = 0;
  let energyAnim: Animation | undefined;
  let sendAnim: Animation | undefined;
  const sparkAnims: (Animation | undefined)[] = [];
  let sparkCursor = 0;
  let prevLen = input.value.length;
  let lastBeat = 0;
  let lastPaint = 0;
  let momentum = 0;

  function ensureMirror(field: HTMLTextAreaElement) {
    if (!mirror) {
      mirror = document.createElement('div');
      mirror.setAttribute('aria-hidden', 'true');
      Object.assign(mirror.style, {
        position: 'fixed',
        top: '-9999px',
        left: '-9999px',
        visibility: 'hidden',
        pointerEvents: 'none',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'break-word',
        wordBreak: 'normal',
        boxSizing: 'border-box',
        contain: 'layout style',
      });
      marker = document.createElement('span');
      marker.textContent = '\u200b';
      document.body.appendChild(mirror);
    }
    const width = field.clientWidth;
    if (width && width !== cachedWidth) {
      const cs = getComputedStyle(field);
      cachedWidth = width;
      mirror.style.width = width + 'px';
      mirror.style.font = cs.font;
      mirror.style.lineHeight = cs.lineHeight;
      mirror.style.letterSpacing = cs.letterSpacing;
      mirror.style.padding = cs.padding;
    }
    return { mirror, marker: marker! };
  }

  function locateCaret(field: HTMLTextAreaElement, container: HTMLElement) {
    const { mirror: m, marker: pin } = ensureMirror(field);
    const pos = field.readOnly ? field.value.length : (field.selectionEnd ?? field.value.length);
    // Bound measurement length for O(1) cost even on multi-kilobyte pastes.
    let sliceStart = 0;
    if (pos > 640) {
      const nl = field.value.lastIndexOf('\n', pos - 480);
      sliceStart = nl >= 0 ? nl + 1 : pos - 640;
    }
    m.textContent = field.value.slice(sliceStart, pos);
    m.appendChild(pin);

    const fieldRect = field.getBoundingClientRect();
    const boxRect = container.getBoundingClientRect();
    const ox = fieldRect.left - boxRect.left;
    const oy = fieldRect.top - boxRect.top;
    const rawX = ox + pin.offsetLeft;
    const rawY = oy + (sliceStart > 0 ? field.clientHeight - 14 : pin.offsetTop - field.scrollTop) + 8;

    const x = Math.max(12, Math.min(Math.max(12, boxRect.width - 12), rawX));
    const y = Math.max(12, Math.min(Math.max(12, boxRect.height - 12), rawY));
    container.style.setProperty('--caret-x', Math.round(x) + 'px');
    container.style.setProperty('--caret-y', Math.round(y) + 'px');
    return { x, y, fx: Math.max(6, Math.min(Math.max(6, fieldRect.width - 6), pin.offsetLeft)), fy: Math.max(8, Math.min(Math.max(8, fieldRect.height - 6), y - oy)) };
  }

  function emitSpark(fx: number, fy: number, intensity: number) {
    const host = sparkHost.value;
    if (!host) return;
    const nodes = host.children;
    if (!nodes.length) return;
    const idx = sparkCursor++ % nodes.length;
    const node = nodes[idx] as HTMLElement;
    sparkAnims[idx]?.cancel();
    const angle = ((sparkCursor * 137.5) % 140 - 70) * (Math.PI / 180) - Math.PI / 2;
    const dist = 8 + intensity * 7;
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist;
    sparkAnims[idx] = node.animate(
      [
        { opacity: 0, transform: `translate3d(${fx}px, ${fy}px, 0) scale(0.35) rotate(45deg)` },
        { opacity: 0.85, transform: `translate3d(${fx + dx * 0.55}px, ${fy + dy * 0.55}px, 0) scale(${0.85 + intensity * 0.25}) rotate(90deg)`, offset: 0.3 },
        { opacity: 0, transform: `translate3d(${fx + dx}px, ${fy + dy - 3}px, 0) scale(0.2) rotate(135deg)` },
      ],
      { duration: 340, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
    );
  }

  function impulse(inserted: boolean) {
    const field = area.value;
    const container = box.value;
    if (!field || !container || reduce.matches || !active()) return;
    const now = performance.now();
    const dt = now - lastBeat;
    lastBeat = now;
    momentum = dt < 180 ? Math.min(1, momentum * 0.75 + 0.38) : dt < 460 ? Math.min(1, momentum * 0.45 + 0.34) : 0.36;
    const peak = +(0.64 + momentum * 0.36).toFixed(3);
    const sustain = +(peak * 0.72).toFixed(3);

    const coords = locateCaret(field, container);
    energyAnim?.cancel();
    energyAnim = container.animate(
      [
        { '--ml-typing': peak },
        { '--ml-typing': sustain, offset: 0.3 },
        { '--ml-typing': 0 },
      ],
      { duration: 620, easing: 'cubic-bezier(0.22, 0.8, 0.32, 1)' }
    );
    if (inserted) emitSpark(coords.fx, coords.fy, momentum);
  }

  function syncCaretOnly() {
    if (reduce.matches || !active()) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const field = area.value;
      const container = box.value;
      if (field && container) locateCaret(field, container);
    });
  }

  function pulseSend() {
    const container = box.value;
    if (!container || reduce.matches || !active()) return;
    sendAnim?.cancel();
    sendAnim = container.animate(
      [{ '--ml-send-pulse': 1 }, { '--ml-send-pulse': 0 }],
      { duration: 380, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
    );
  }

  function reset() {
    cancelAnimationFrame(raf);
    energyAnim?.cancel();
    sendAnim?.cancel();
    for (const anim of sparkAnims) anim?.cancel();
    prevLen = input.value.length;
    lastPaint = 0;
    momentum = 0;
  }

  watch(
    [input, active],
    () => {
      if (!active() || reduce.matches) {
        reset();
        return;
      }
      const nextLen = input.value.length;
      const inserted = nextLen > prevLen && input.value.trim().length > 0;
      const edited = nextLen !== prevLen;
      prevLen = nextLen;
      if (!edited) return;
      cancelAnimationFrame(raf);
      const now = performance.now();
      if (now - lastPaint >= 12) {
        lastPaint = now;
        impulse(inserted);
      } else {
        raf = requestAnimationFrame(() => {
          lastPaint = performance.now();
          impulse(inserted);
        });
      }
    },
    { flush: 'post' }
  );

  function onMotionChange() {
    if (reduce.matches) reset();
  }
  reduce.addEventListener('change', onMotionChange);
  onBeforeUnmount(() => {
    reduce.removeEventListener('change', onMotionChange);
    reset();
    mirror?.remove();
    mirror = undefined;
    marker = undefined;
  });

  return { syncCaretOnly, pulseSend };
}
