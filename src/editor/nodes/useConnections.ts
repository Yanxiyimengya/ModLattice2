import { computed, ref, shallowRef, watch, type Ref } from 'vue';
import { world } from './geometry';
import { anchor, curve } from './routes';
import type { Box, Camera, Connection, GraphPort, Point } from './types';

interface Draft { from: string; out: string; pointer?: number; start?: Point }
export function useConnections(host: {
  validate?: (request: Connection) => boolean | string;
  revision?: unknown;
  locked?: boolean;
}, pane: Ref<HTMLElement | undefined>, camera: Camera, boxes: Ref<Box[]>, ports: Ref<Map<string,GraphPort[]>>,
  point: (event: MouseEvent) => Point, begin: (node: string, port: string) => void, connect: (request: Connection) => void) {
  const draft = shallowRef<Draft>();
  const warning = ref('');
  const cursor = shallowRef<Point>();
  const hover = ref('');
  const candidate = ref<string>();
  const byId = computed(() => new Map(boxes.value.map(n => [n.id,n])));
  function find(id: string, side: GraphPort['side'], port?: string) {
    const available = ports.value.get(id)?.filter(p => p.side === side && !p.disabled);
    // A drop on the body is only unambiguous with one enabled input.
    if (port === undefined) return available?.length === 1 ? available[0] : undefined;
    return available?.find(p => p.id === port);
  }
  const line = computed(() => {
    const link = draft.value, pos = cursor.value;
    if (!link || !pos) return;
    const source = byId.value.get(link.from), port = find(link.from,'out',link.out);
    if (!source || !port) return;
    const to = byId.value.get(hover.value), input = find(hover.value,'in',candidate.value);
    return curve(anchor(source,port), to && input ? anchor(to,input) : pos);
  });
  function cancel() {
    draft.value = undefined;
    cursor.value = undefined;
    hover.value = '';
    candidate.value = undefined;
    warning.value = '';
  }
  watch([() => host.revision, () => host.locked], cancel, {flush:'sync'});
  watch(ports, () => {
    const link = draft.value;
    if (link && !find(link.from,'out',link.out)) cancel();
  });
  function check(to: string, port?: string) {
    const link = draft.value, input = find(to,'in',port);
    if (!host.validate || host.locked || !link || !input || !find(link.from,'out',link.out)) return;
    const request = {from:link.from, out:link.out, to, input:input.id};
    return {request, result:host.validate(request)};
  }
  const valid = computed(() => check(hover.value,candidate.value)?.result === true);
  function attach(to: string, port?: string) {
    const target = check(to,port);
    cancel();
    if (target?.result === true) connect(target.request);
    else if (typeof target?.result === 'string') warning.value = target.result;
  }
  function start(from: string, port: GraphPort, ev?: PointerEvent) {
    if (!host.validate || host.locked || port.disabled || (ev && ev.button !== 0)) return;
    if (port.side === 'in') {
      if (draft.value) attach(from,port.id);
      return;
    }
    const old = draft.value;
    cancel();
    if (old?.from === from && old.out === port.id) return;
    begin(from,port.id);
    draft.value = {from, out:port.id, pointer:ev?.pointerId, start:ev && point(ev)};
    pane.value?.focus({preventScroll:true});
    if (ev?.isTrusted) (ev.currentTarget as Element).setPointerCapture(ev.pointerId);
  }
  function move(ev: PointerEvent | WheelEvent) {
    const link = draft.value;
    if (!link || ('pointerId' in ev && link.pointer !== undefined && link.pointer !== ev.pointerId)) return;
    const p = point(ev);
    if (link.start && !cursor.value && Math.hypot(p.x-link.start.x,p.y-link.start.y)<3) return;
    cursor.value = world(camera,p);
    const el = document.elementFromPoint(ev.clientX,ev.clientY);
    const node = el?.closest<HTMLElement>('[data-graph-node]');
    const port = el?.closest<HTMLElement>('[data-graph-port]');
    hover.value = node && pane.value?.contains(node) && port?.dataset.side !== 'out' ? node.dataset.graphNode! : '';
    candidate.value = port?.dataset.graphPort;
  }
  function finish(ev: PointerEvent) {
    const link = draft.value;
    if (link?.pointer !== ev.pointerId) return;
    move(ev);
    if (!cursor.value) draft.value = {from:link.from, out:link.out}; // Click then click.
    else attach(hover.value,candidate.value);
  }
  return {draft, line, hover, candidate, valid, warning, cancel, start, move, finish, attach};
}
