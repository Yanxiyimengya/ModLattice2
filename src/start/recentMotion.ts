import { nextTick, onUnmounted, watch, type Ref } from 'vue';
import type { Layout } from './projects';

function visibleParts(results: HTMLElement) {
  const viewport = results.getBoundingClientRect();
  const boxes = new Map<Element, DOMRect>();
  for (const frame of results.querySelectorAll('.open-project')) {
    const box = frame.getBoundingClientRect();
    if (box.bottom <= viewport.top || box.top >= viewport.bottom) continue;
    boxes.set(frame, box);
    for (const part of frame.parentElement!.querySelectorAll('.project-icon, .identity')) {
      boxes.set(part, part.getBoundingClientRect());
    }
  }
  return boxes;
}

export function useRecentMotion(layout: Ref<Layout>, results: Ref<HTMLElement | undefined>) {
  const running = new Set<Animation>();
  function stop() {
    for (const animation of running) animation.cancel();
    running.clear();
  }
  function play(element: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
    const animation = element.animate(frames, options);
    running.add(animation);
    animation.onfinish = animation.oncancel = () => running.delete(animation);
  }

  watch(layout, async () => {
    const panel = results.value;
    if (!panel?.clientWidth || matchMedia('(prefers-reduced-motion: reduce)').matches) return stop();

    // Read the painted positions before cancelling a partially completed switch.
    const before = visibleParts(panel);
    stop();
    await nextTick(); // includes focus and scroll restoration in the destination layout
    if (panel !== results.value) return;
    const motion = { duration: 240, easing: 'cubic-bezier(.2, .75, .25, 1)' };
    for (const [element, to] of visibleParts(panel)) {
      const from = before.get(element);
      const frame = element.classList.contains('open-project');
      if (frame) {
        // Paths and dates reflow between columns. Reveal them as the title settles.
        const row = element.parentElement!;
        const details = from ? row.querySelectorAll('.location, time, .star, .remove-project') : [row];
        for (const part of details) {
          play(part, [{ opacity: 0, translate: '0 5px' }, { opacity: 1, translate: '0 0' }],
            { duration: 145, delay: 95, fill: 'backwards', easing: 'ease-out' });
        }
      }
      if (!from) continue;
      // Resize only the empty frame. Icons and text move at their natural size.
      const translate = `${from.x - to.x}px ${from.y - to.y}px`;
      if (frame) {
        const scale = `${from.width / to.width} ${from.height / to.height}`;
        // Keep crossing borders faint until their destination cells separate.
        const opacity = element.ariaPressed === 'true' ? .3 : 0;
        play(element, [{ translate, scale, opacity }, { opacity, offset: .75 },
          { translate: '0 0', scale: '1', opacity: 1 }], motion);
      } else {
        play(element, [{ translate }, { translate: '0 0' }], motion);
      }
    }
  });
  onUnmounted(stop);
  return stop;
}
