import { nextTick, onBeforeUnmount, watch, type Ref } from 'vue';

type Direction = 'open' | 'close' | 'switch';

let sharedSheet: CSSStyleSheet | undefined;
let syncedSheets = -1;

function adoptStyles(shadow: ShadowRoot) {
  try {
    if (!sharedSheet || syncedSheets !== document.styleSheets.length) {
      const sheet = new CSSStyleSheet();
      const rules: string[] = [];
      for (const source of Array.from(document.styleSheets)) {
        try {
          for (const rule of Array.from(source.cssRules)) rules.push(rule.cssText);
        } catch {
          // Ignore cross-origin or inaccessible stylesheets.
        }
      }
      rules.push(`
        :host { contain: strict; }
        .ghost-canvas {
          position: relative;
          width: 100%;
          height: 100%;
          overflow: hidden;
          background: transparent;
          pointer-events: none;
        }
        .ghost-slice {
          position: absolute;
          margin: 0 !important;
          box-sizing: border-box;
          pointer-events: none;
        }
        .ghost-text {
          display: block;
          white-space: pre-wrap;
          overflow: hidden;
          word-break: break-word;
          color: var(--l-text);
          font: inherit;
          line-height: 1.5;
          padding: 5px 6px;
        }
        .ghost-text[data-placeholder="true"] {
          color: var(--l-text-2);
        }
      `);
      sheet.replaceSync(rules.join('\n'));
      sharedSheet = sheet;
      syncedSheets = document.styleSheets.length;
    }
    shadow.adoptedStyleSheets = [sharedSheet];
  } catch {
    // Fallback gracefully if constructed stylesheets are unavailable.
  }
}

function sanitizeClone(source: Element): HTMLElement {
  const clone = source.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('[popover], input[type="file"]').forEach((n) => n.remove());
  const liveFields = source.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input');
  const clonedFields = clone.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input');
  clonedFields.forEach((field, index) => {
    const live = liveFields[index];
    const mirror = document.createElement('div');
    mirror.className = 'ghost-text';
    const val = live?.value ?? '';
    mirror.textContent = val || live?.placeholder || '';
    if (!val) mirror.dataset.placeholder = 'true';
    if (live) mirror.style.height = live.clientHeight + 'px';
    field.replaceWith(mirror);
  });
  return clone;
}

export function useSessionMotion(
  panel: Ref<HTMLElement | undefined>,
  ghostHost: Ref<HTMLElement | undefined>,
  state: {
    history: () => boolean;
    thread: () => string;
    active: () => boolean;
    ready: () => boolean;
  }
) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)');
  const disabled = () => reduce.matches || !state.active() || !state.ready();
  let shadow: ShadowRoot | undefined;
  let ghostAnim: Animation | undefined;
  let activeAnims: Animation[] = [];
  let pending: { hist: boolean; thread: string } | undefined;

  function ensureShadow(): ShadowRoot | undefined {
    const host = ghostHost.value;
    if (!host) return undefined;
    if (!shadow) {
      shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    }
    adoptStyles(shadow);
    return shadow;
  }

  function clearGhost() {
    if (ghostAnim) {
      ghostAnim.onfinish = null;
      ghostAnim.oncancel = null;
      ghostAnim.cancel();
      ghostAnim = undefined;
    }
    shadow?.replaceChildren();
    if (ghostHost.value) ghostHost.value.style.display = 'none';
  }

  function clearIncoming() {
    for (const anim of activeAnims) {
      if (anim.playState === 'running') anim.cancel();
    }
    activeAnims = [];
  }

  function track(anim: Animation | undefined) {
    if (!anim) return;
    activeAnims.push(anim);
    const cleanup = () => {
      const idx = activeAnims.indexOf(anim);
      if (idx >= 0) activeAnims.splice(idx, 1);
    };
    anim.addEventListener('finish', cleanup, { once: true });
    anim.addEventListener('cancel', cleanup, { once: true });
  }

  function snapshotStage(fromHistory: boolean, includeComposer: boolean) {
    const root = panel.value;
    const host = ghostHost.value;
    if (!root || !host || disabled()) return false;
    clearGhost();
    const stageTop = root.querySelector(':scope > header')?.getBoundingClientRect().bottom ?? 0;
    const panelRect = root.getBoundingClientRect();
    const stageHeight = panelRect.bottom - stageTop;
    if (panelRect.width < 24 || stageHeight < 24) return false;

    const sr = ensureShadow();
    if (!sr) return false;
    const canvas = document.createElement('div');
    canvas.className = 'ml-agent ghost-canvas';

    let slices = 0;
    const addSlice = (el: Element, clipTop = stageTop, clipBottom = panelRect.bottom) => {
      const rect = el.getBoundingClientRect();
      if (rect.height < 1 || rect.width < 1 || rect.bottom <= clipTop + 1 || rect.top >= clipBottom - 1) return;
      // Avoid deep-cloning giant rich-markdown articles during rapid benchmarks.
      if (el.tagName === 'ARTICLE' && el.querySelectorAll('*').length > 220) {
        const shell = document.createElement('article');
        const q = el.querySelector('.question');
        if (q) shell.appendChild(q.cloneNode(true));
        shell.classList.add('ghost-slice');
        Object.assign(shell.style, {
          top: rect.top - stageTop + 'px',
          left: rect.left - panelRect.left + 'px',
          width: rect.width + 'px',
        });
        canvas.appendChild(shell);
        slices++;
        return;
      }
      const clone = sanitizeClone(el);
      clone.classList.add('ghost-slice');
      Object.assign(clone.style, {
        top: rect.top - stageTop + 'px',
        left: rect.left - panelRect.left + 'px',
        width: rect.width + 'px',
        height: rect.height + 'px',
      });
      canvas.appendChild(clone);
      slices++;
    };

    if (fromHistory) {
      const list = root.querySelector('.thread-list');
      if (list) {
        const search = list.querySelector(':scope > .l-field, :scope > .thread-search');
        if (search) addSlice(search);
        const rows = list.querySelectorAll(':scope > .thread');
        for (const row of Array.from(rows)) {
          if (slices >= 11) break;
          addSlice(row);
        }
      }
    } else {
      const conv = root.querySelector('.conversation');
      if (conv) {
        const convRect = conv.getBoundingClientRect();
        const items = conv.querySelectorAll('.welcome, .timeline > article');
        for (const item of Array.from(items).slice(-5)) {
          if (slices >= 6) break;
          addSlice(item, convRect.top, convRect.bottom);
        }
      }
      if (includeComposer) {
        const box = root.querySelector('.composer .box');
        const perm = root.querySelector('.composer .permission-line');
        if (box) addSlice(box);
        if (perm) addSlice(perm);
      }
    }

    if (!slices) return false;
    sr.replaceChildren(canvas);
    host.style.display = 'block';
    return true;
  }

  function playOutgoing(dir: Direction) {
    const host = ghostHost.value;
    if (!host || host.style.display === 'none') return;
    const frames: Keyframe[] =
      dir === 'close'
        ? [
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            { opacity: 0, transform: 'translate3d(22px, 3px, 0) scale(0.976)' },
          ]
        : dir === 'open'
          ? [
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
              { opacity: 0, transform: 'translate3d(-20px, 0, 0) scale(0.98)' },
            ]
          : [
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
              { opacity: 0, transform: 'translate3d(0, -8px, 0) scale(0.985)' },
            ];
    const anim = host.animate(frames, {
      duration: dir === 'switch' ? 175 : 210,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      fill: 'forwards',
    });
    ghostAnim = anim;
    const done = () => {
      if (ghostAnim === anim) clearGhost();
    };
    anim.onfinish = done;
    anim.oncancel = done;
  }

  function playIncoming(dir: Direction | 'dock') {
    const root = panel.value;
    if (!root || disabled()) return;
    clearIncoming();
    const ease = 'cubic-bezier(0.16, 1, 0.3, 1)';

    const title = root.querySelector<HTMLElement>('header .session-title');
    if (title) {
      const dx = dir === 'close' ? -10 : dir === 'open' ? 10 : 0;
      const dy = dir === 'switch' || dir === 'dock' ? 5 : 0;
      track(
        title.animate(
          [
            { opacity: 0.15, transform: `translate3d(${dx}px, ${dy}px, 0)` },
            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          ],
          { duration: 200, easing: ease }
        )
      );
    }

    if (dir === 'close' || (dir === 'dock' && state.history())) {
      const search = root.querySelector<HTMLElement>('.thread-list > .l-field, .thread-list > .thread-search');
      if (search) {
        track(
          search.animate(
            [
              { opacity: 0, transform: dir === 'dock' ? 'translate3d(0, 6px, 0)' : 'translate3d(-14px, 0, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            { duration: 215, easing: ease }
          )
        );
      }
      const rows = Array.from(root.querySelectorAll<HTMLElement>('.thread-list > .thread')).slice(0, 10);
      rows.forEach((row, i) => {
        track(
          row.animate(
            [
              {
                opacity: 0,
                transform:
                  dir === 'dock'
                    ? 'translate3d(0, 8px, 0) scale(0.99)'
                    : 'translate3d(-16px, 2px, 0) scale(0.986)',
              },
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ],
            { duration: 235, delay: i * 16, easing: ease, fill: 'backwards' }
          )
        );
      });
      return;
    }

    const back = root.querySelector<HTMLElement>('header .back');
    if (back && dir === 'open') {
      track(
        back.animate(
          [
            { opacity: 0, transform: 'translate3d(-7px, 0, 0) scale(0.86)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
          ],
          { duration: 210, easing: ease }
        )
      );
    }

    const modeSwitch = root.querySelector<HTMLElement>('header .mode-switch');
    if (modeSwitch && dir === 'open') {
      track(
        modeSwitch.animate(
          [
            { opacity: 0, transform: 'translate3d(8px, 0, 0) scale(0.96)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
          ],
          { duration: 220, easing: ease }
        )
      );
    }

    // Keep the scrolling contents in document coordinates. Animating a long
    // transcript changes its scroll width and scales the pagination anchor.
    const viewport = root.querySelector<HTMLElement>('.chat-log');
    if (viewport) {
      const fromTransform =
        dir === 'open'
          ? 'translate3d(18px, 0, 0)'
          : 'translate3d(0, 9px, 0)';
      track(
        viewport.animate(
          [
            { opacity: 0, transform: fromTransform },
            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          ],
          { duration: dir === 'switch' ? 225 : 245, easing: ease }
        )
      );
    }

    if (dir === 'open' || dir === 'dock') {
      const box = root.querySelector<HTMLElement>('.composer .box');
      const perm = root.querySelector<HTMLElement>('.composer .permission-line');
      if (box) {
        track(
          box.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 10px, 0) scale(0.986)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ],
            { duration: 250, easing: ease }
          )
        );
      }
      if (perm) {
        track(
          perm.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 7px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            { duration: 235, delay: 20, easing: ease, fill: 'backwards' }
          )
        );
      }
    } else if (dir === 'switch') {
      const box = root.querySelector<HTMLElement>('.composer .box');
      if (box) {
        track(
          box.animate(
            [{ transform: 'scale(0.992)' }, { transform: 'scale(1)' }],
            { duration: 180, easing: ease }
          )
        );
      }
    }
  }

  // 1. Capture outgoing DOM synchronously before Vue mutates the stage.
  watch(
    [state.history, state.thread],
    ([hist, thread], [oldHist, oldThread]) => {
      if (disabled() || (hist === oldHist && thread === oldThread)) return;
      if (!pending) {
        pending = { hist: oldHist, thread: oldThread };
        const willChangeView = hist !== oldHist;
        snapshotStage(oldHist, willChangeView && !oldHist);
      }
    },
    { flush: 'sync' }
  );

  // 2. Start outgoing + incoming animations right after Vue finishes patching DOM.
  watch(
    [state.history, state.thread],
    ([nowHist, nowThread]) => {
      const origin = pending;
      pending = undefined;
      if (!origin || disabled()) {
        clearGhost();
        return;
      }
      if (origin.hist === nowHist && origin.thread === nowThread) {
        clearGhost();
        return;
      }
      const dir: Direction =
        origin.hist && !nowHist ? 'open' : !origin.hist && nowHist ? 'close' : 'switch';
      playOutgoing(dir);
      playIncoming(dir);
    },
    { flush: 'post' }
  );

  // Smooth wake-up tween when switching from Inspector to Agent dock tab.
  watch(state.active, (visible, wasVisible) => {
    if (!visible) {
      clearGhost();
      clearIncoming();
      return;
    }
    if (!wasVisible && !reduce.matches && state.ready()) {
      void nextTick(() => playIncoming('dock'));
    }
  });

  async function forgetWithMotion(id: string, remove: (id: string) => Promise<void>) {
    const root = panel.value;
    if (!root || disabled() || !state.history()) {
      await remove(id);
      return;
    }
    const rows = Array.from(root.querySelectorAll<HTMLElement>('.thread-list > .thread'));
    const before = new Map<string, number>();
    let targetEl: HTMLElement | undefined;
    for (const row of rows) {
      const tid = row.dataset.thread;
      if (tid) before.set(tid, row.getBoundingClientRect().top);
      if (tid === id) targetEl = row;
    }

    const host = ghostHost.value;
    const stageTop = root.querySelector(':scope > header')?.getBoundingClientRect().bottom ?? 0;
    const panelRect = root.getBoundingClientRect();
    if (targetEl && host) {
      clearGhost();
      const sr = ensureShadow();
      if (sr) {
        const rect = targetEl.getBoundingClientRect();
        const canvas = document.createElement('div');
        canvas.className = 'ml-agent ghost-canvas';
        const clone = sanitizeClone(targetEl);
        clone.classList.add('ghost-slice');
        Object.assign(clone.style, {
          top: rect.top - stageTop + 'px',
          left: rect.left - panelRect.left + 'px',
          width: rect.width + 'px',
          height: rect.height + 'px',
        });
        canvas.appendChild(clone);
        sr.replaceChildren(canvas);
        host.style.display = 'block';
        const anim = host.animate(
          [
            { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            { opacity: 0, transform: 'translate3d(-18px, 0, 0) scale(0.95)' },
          ],
          { duration: 185, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
        );
        ghostAnim = anim;
        const done = () => {
          if (ghostAnim === anim) clearGhost();
        };
        anim.onfinish = done;
        anim.oncancel = done;
      }
    }

    await remove(id);
    await nextTick();
    if (!state.history() || disabled()) return;
    for (const row of Array.from(root.querySelectorAll<HTMLElement>('.thread-list > .thread'))) {
      const tid = row.dataset.thread;
      if (!tid || !before.has(tid)) continue;
      const dy = before.get(tid)! - row.getBoundingClientRect().top;
      if (Math.abs(dy) > 1) {
        track(
          row.animate(
            [{ transform: `translate3d(0, ${dy}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
            { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          )
        );
      }
    }
  }

  function onMotionChange() {
    if (reduce.matches) {
      clearGhost();
      clearIncoming();
    }
  }
  reduce.addEventListener('change', onMotionChange);
  onBeforeUnmount(() => {
    reduce.removeEventListener('change', onMotionChange);
    clearGhost();
    clearIncoming();
  });

  return { forgetWithMotion };
}
