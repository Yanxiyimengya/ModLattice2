import { nextTick, onBeforeUnmount, watch, type Ref } from 'vue';
import type { Block } from '../../../electron/composition/tree';
import type { Board } from './board';

const ease = 'cubic-bezier(.2,.75,.25,1)';

// Coordinates are relative to the enclosing puzzle. Moving a container
// moves its contents once, even if its entire subtree changes position.
function positions(canvas: HTMLElement) {
  return new Map(Array.from(canvas.querySelectorAll<HTMLElement>('[data-owner]'), el =>
    [el.dataset.owner!, { el, y:el.offsetTop, parent:el.offsetParent }]));
}

export function useBlockMotion(view: Board, canvas: Ref<HTMLElement | undefined>, drag: Ref<Block | undefined>) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const playing = new Map<Animation,() => void>();
  function play(el: HTMLElement, frames: Keyframe[], duration: number, done?: () => void) {
    const animation = el.animate(frames,{ duration, easing:ease, fill:'both' });
    function complete() {
      if (!playing.delete(animation)) return;
      animation.cancel();
      done?.();
    }
    playing.set(animation,complete);
    animation.onfinish = animation.oncancel = complete;
  }
  function finish() {
    for (const complete of playing.values()) complete();
  }
  reduced.addEventListener('change',finish);
  watch(drag, block => { if (block) finish(); }, {flush:'sync'});

  // Read layout only for committed edits, never for dragover or typing.
  const unsubscribe = view.model.onChange((tree,kind) => {
    if (!canvas.value || kind === 'update') return;
    // The preference can change between two key presses, before the
    // MediaQueryList change event is delivered on the next frame.
    finish();
    if (reduced.matches) return;
    const before = positions(canvas.value);
    nextTick(async () => {
      // Reveal the focused cap using its final position before translating it.
      await Promise.resolve();
      if (!canvas.value || view.tree !== tree || drag.value || reduced.matches) return;
      const after = positions(canvas.value);
      const limit = canvas.value.clientHeight;
      for (const [id,{ el,y,parent }] of after) {
        const old = before.get(id);
        if (old?.el === el && old.parent === parent) {
          const delta = Math.max(-limit,Math.min(limit,old.y-y));
          if (delta) play(el,[{ transform:`translateY(${delta}px)` },{ transform:'none' }],165);
        } else {
          const owner = parent instanceof HTMLElement && parent.dataset.owner;
          if (owner && before.get(owner)?.el !== parent) continue;
          play(el,[{ opacity:.45, transform:'translateY(-7px)' },{ opacity:1, transform:'none' }],155);
        }
      }
    });
  });

  // Only explicit disclosure gestures animate socket height. Drag previews
  // must always have their final hit area on the first frame.
  let folding: string | undefined;
  function toggle(id: string) {
    finish();
    folding = id;
    if (view.folded.has(id)) view.folded.delete(id);
    else view.folded.add(id);
    nextTick(() => { folding = undefined; });
  }
  function socket(el: Element, done: () => void, opening: boolean) {
    if (!folding || el.parentElement?.dataset.owner !== folding || reduced.matches || drag.value) return done();
    const bay = el as HTMLElement;
    const height = bay.offsetHeight, margin = getComputedStyle(bay).marginBottom;
    if (!height) return done();
    // Open the lower rail before the mouth, then retract it last. This
    // keeps the two connectors from crossing at small intermediate heights.
    const rail = parseFloat(margin) / (height + parseFloat(margin));
    const frames = [
      { height:'0px', marginBottom:'0px', opacity:0 },
      { height:'0px', marginBottom:margin, opacity:0, offset:opening ? rail : 1-rail },
      { height:height+'px', marginBottom:margin, opacity:1 },
    ];
    bay.inert = true;
    play(bay,opening ? frames : frames.reverse(),180,() => {
      bay.inert = false;
      done();
    });
  }
  onBeforeUnmount(() => {
    unsubscribe();
    reduced.removeEventListener('change',finish);
    finish();
  });
  return { toggle, socket };
}
