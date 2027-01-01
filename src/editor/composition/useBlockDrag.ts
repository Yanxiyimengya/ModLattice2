import { computed, onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from 'vue';
import type { Block, Location, Row } from '../../../electron/composition/tree';
import { connector, destinations, visibleRows, type Board } from './board';

const reach = 11;
// Keep the exact surface that opened the gap. An insertion can displace
// that surface or expose blank space beside a narrower preview.
function previewOrigin(element: Element, area: HTMLElement, x: number, y: number) {
  const { scrollLeft, scrollTop } = area;
  const body = element.closest('[data-block], [data-empty]');
  const shell = element.closest('[data-owner]');
  let bounds = body?.getBoundingClientRect();
  if (!bounds && shell) {
    const cap = shell.querySelector(':scope > [data-block]')!.getBoundingClientRect();
    const { bottom } = shell.getBoundingClientRect();
    if (y >= bottom) bounds = new DOMRect(cap.left+connector.left,bottom,connector.width,connector.depth);
    for (const socket of shell.querySelectorAll(':scope > .socket')) {
      const bay = socket.getBoundingClientRect();
      const end = socket.nextElementSibling?.getBoundingClientRect().top ?? bottom;
      if (y >= bay.bottom && y < end) {
        bounds = new DOMRect(cap.left,bay.bottom,cap.width,end-bay.bottom);
        break;
      }
      if (y >= bay.top && y < bay.bottom && x < bay.left) {
        bounds = new DOMRect(cap.left,bay.top,bay.left-cap.left,bay.height);
        break;
      }
    }
  }
  return (hit: Element, px: number, py: number) => {
    if (area.scrollLeft !== scrollLeft || area.scrollTop !== scrollTop) return false;
    if (x === px && y === py) return true;
    // On the same cap, keep resolving its upper/lower halves and recursive
    // centre normally. Only compensate for a surface moved by the gap.
    if (!bounds || body?.contains(hit)) return false;
    const margin = hit.closest('[data-owner]') ? 0 : reach;
    return px >= bounds.left-margin && px <= bounds.right+margin &&
      py >= bounds.top && py < bounds.bottom;
  };
}

export function useBlockDrag(
  props: { board: Board; locked?: boolean; external?: (transfer: DataTransfer) => Block | undefined },
  canvas: Ref<HTMLElement | undefined>, place: (block: Block, at: Location) => void,
  remove: (row: Row) => void,
) {
  const { board:view } = props, { model } = view;
  const drag = shallowRef<Block>();
  const target = shallowRef<Location>();
  const denied = shallowRef<string>();
  // Only drags started on this canvas can remove an existing block.
  const moving = shallowRef<Row>();
  const removable = computed(() => !props.locked && !!moving.value && model.canRemove(moving.value.block.id));
  const removing = shallowRef(false);
  // Build once per gesture, not on every dragover. The exact gap is
  // checked separately for ordered slots, moves and host-defined rules.
  const offers = computed(() => {
    const result = new Map<string,Location[]>(), b = drag.value;
    if (b) for (const row of [model.row(view.tree.id)!, ...visibleRows(view)]) {
      const options = destinations(model,row.block,b);
      if (options.length) result.set(row.block.id,options);
    }
    return result;
  });
  let frame = 0, dx = 0, dy = 0, x = 0, y = 0;
  let inOrigin: ReturnType<typeof previewOrigin> | undefined;
  function clearTarget() {
    inOrigin = undefined;
    target.value = undefined;
    denied.value = undefined;
    cancelAnimationFrame(frame);
    frame = dx = dy = 0;
  }
  function cancel() {
    clearTarget();
    removing.value = false;
    moving.value = undefined;
    drag.value = undefined;
  }
  function begin(event: DragEvent, block: Block) {
    if (props.locked || !event.dataTransfer) return event.preventDefault();
    moving.value = canvas.value?.contains(event.currentTarget as Node) ? model.row(block.id) : undefined;
    drag.value = block;
    event.dataTransfer.setData('application/x-composition-block', block.id);
    event.dataTransfer.effectAllowed = moving.value ? 'move' : 'copy';
  }
  function outside(event: DragEvent) {
    if (!drag.value && event.dataTransfer && !props.locked) drag.value = props.external?.(event.dataTransfer);
  }
  function hit(element: Element, b: Block) {
    if (element.closest('[data-preview]')) return target.value;
    const shell = element.closest<HTMLElement>('[data-owner]');
    if (shell) {
      const row = model.row(shell.dataset.owner!)!;
      const inside = offers.value.get(row.block.id);
      const socket = element.closest<HTMLElement>('[data-empty]');
      if (socket) return inside?.find(at => at.slot === socket.dataset.empty);
      const cap = shell.querySelector<HTMLElement>(':scope > [data-block]')!.getBoundingClientRect();
      const edge = y < cap.top + cap.height/2 ? 0 : 1;
      const gap = { parent:row.parent, slot:row.slot, index:row.index + edge };
      // Recursive types can be siblings or children. Near a seam prefer
      // the sibling connection. The middle of the cap opens its socket.
      if (inside && y >= cap.top + 7 && y <= cap.bottom - 7) return inside[0];
      if (model.canPlace(b,gap)) return gap;
      return inside?.[0];
    }
    // Independent scripts have real space between them. A drop in that
    // space belongs to the gap there, not always to the end of the canvas.
    const rootSlot = element.closest<HTMLElement>('.root-slot');
    if (rootSlot) {
      const after = Array.from(rootSlot.querySelectorAll<HTMLElement>(':scope > [data-owner]'))
        .find(node => node.getBoundingClientRect().top > y);
      const slot = rootSlot.dataset.slot!;
      const index = after ? model.row(after.dataset.owner!)!.index : view.tree.slots[slot]?.length ?? 0;
      const to = { parent:view.tree.id, slot, index };
      if (model.canPlace(b,to)) return to;
      return;
    }
    return offers.value.get(view.tree.id)?.[0];
  }
  function point() {
    const element = document.elementFromPoint(x,y), area = canvas.value;
    if (!element || !area?.contains(element) || !drag.value) return clearTarget();
    if (inOrigin?.(element,x,y)) return;
    let surface = element;
    if (target.value && !element.closest('[data-block],[data-empty]')) {
      const preview = area.querySelector<HTMLElement>('[data-preview]');
      if (preview) {
        const gap = preview.getBoundingClientRect(), slot = preview.parentElement!.getBoundingClientRect();
        const margin = element.closest('[data-owner]') ? 0 : reach;
        if (y >= gap.top && y < gap.bottom && x >= slot.left-margin && x <= slot.right+margin) return;
      }
    }
    let at = hit(element,drag.value);
    // Small horizontal tolerance at the open end of a socket. Never
    // tunnel through a hit on an incompatible block to its ancestor.
    if (!at && !element.closest('[data-owner]')) {
      for (const delta of [-reach,reach]) {
        const near = document.elementFromPoint(x+delta,y);
        if (near && area.contains(near) && near.closest('[data-owner]')) at = hit(near,drag.value);
        if (at && near) { surface = near; break; }
      }
    }
    if (target.value?.parent !== at?.parent || target.value?.slot !== at?.slot || target.value?.index !== at?.index) {
      inOrigin = at && previewOrigin(surface,area,x,y);
      target.value = at;
    }
    denied.value = at ? undefined : element.closest<HTMLElement>('[data-owner]')?.dataset.owner ?? view.tree.id;
  }
  function scroll() {
    frame = 0;
    const area = canvas.value;
    if (!area || !drag.value || !(dx || dy)) return;
    const top = area.scrollTop, left = area.scrollLeft;
    area.scrollBy(dx,dy);
    if (top !== area.scrollTop || left !== area.scrollLeft) {
      point();
      frame = requestAnimationFrame(scroll);
    }
  }
  function over(event: DragEvent) {
    if (!event.dataTransfer || props.locked || !drag.value) return;
    removing.value = false;
    x = event.clientX; y = event.clientY;
    point();
    event.dataTransfer.dropEffect = target.value ? moving.value ? 'move' : 'copy' : 'none';
    if (target.value) event.preventDefault();
    const rect = canvas.value!.getBoundingClientRect();
    dx = x < rect.left+20 ? -6 : x > rect.right-20 ? 6 : 0;
    dy = y < rect.top+24 ? -7 : y > rect.bottom-24 ? 7 : 0;
    if (!frame && (dx || dy)) frame = requestAnimationFrame(scroll);
  }
  function overLibrary(event: DragEvent) {
    if (!event.dataTransfer || !removable.value) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (!removing.value) clearTarget();
    removing.value = true;
  }
  function dropLibrary() {
    const row = removable.value && moving.value;
    cancel();
    if (row && model.row(row.block.id) === row) remove(row);
  }
  function drop(event: DragEvent) {
    const block = drag.value;
    // Commit the last visible preview, including when it shifted the cap
    // under the pointer. Recalculate if Chromium coalesced the last move.
    if (event.clientX !== x || event.clientY !== y) {
      x = event.clientX; y = event.clientY;
      point();
    }
    const to = target.value;
    cancel();
    if (block && to) place(block,to);
  }
  function escape(event: KeyboardEvent) { if (event.key === 'Escape') cancel(); }
  watch(() => [view.tree, props.locked], cancel);
  onMounted(() => {
    window.addEventListener('dragstart', outside);
    window.addEventListener('dragend', cancel, true);
    window.addEventListener('drop', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', escape, true);
  });
  onBeforeUnmount(() => {
    cancel();
    window.removeEventListener('dragstart', outside);
    window.removeEventListener('dragend', cancel, true);
    window.removeEventListener('drop', cancel);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('keydown', escape, true);
  });
  return { drag, target, denied, offers, begin, over, drop, clearTarget, removable, removing, overLibrary, dropLibrary };
}
