import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue';
import { bounds, contains, finite, fitGraph, gridStyle, intersects, maxZoom, moveGroup, options, viewport, world, zoomAt } from './geometry';
import { arrange, insertion, layout, positions } from './layout';
import type { Arrangement, Box, Camera, GraphEdge, GraphNode, GraphOptions, GraphState, Point, Rect } from './types';

interface Host<T extends GraphNode> {
  nodes: T[];
  edges: GraphEdge[];
  selected: string[];
  state: GraphState;
  tiled?: boolean;
}
type Drag = {
  pointer: number; start: Point; origin: Camera; moved: boolean;
  ids: string[]; additive: boolean;
} & ({ kind: 'nodes'; anchor: Box; group: Box[] } | {kind: 'box' | 'pan'} |
     { kind: 'map'; projection: Camera; offset: Point; rect: DOMRect });

export function useNodeCanvas<T extends GraphNode>(host: Host<T>, select: (ids: string[]) => void,
    change: (patch: GraphState) => void, extent: () => Rect) {
  const pane = ref<HTMLElement>();
  const camera = reactive<Camera>({x:0, y:0, scale:1, fitted:true});
  const settings = computed(() => options(host.state.options));
  const minimap = computed(() => settings.value.minimap ?? ((camera.width ?? 0) >= 470 && (camera.height ?? 0) >= 290));
  const style = computed(() => gridStyle(camera, settings.value));
  const base = computed(() => layout(host.nodes, host.edges, host.state.nodes, host.tiled));
  const preview = shallowRef<ReturnType<typeof positions>>();
  const boxes = computed(() => {
    const moved = preview.value;
    return moved ? base.value.map(n => Object.hasOwn(moved,n.id) ? {...n, ...moved[n.id]} : n) : base.value;
  });
  const selected = computed(() => {
    const set = new Set(host.selected);
    return base.value.filter(n => set.has(n.id));
  });
  const transform = computed(() => `translate(${camera.x}px,${camera.y}px) scale(${camera.scale})`);
  const boxMode = ref(false);
  const marquee = ref<Rect>();
  const hits = computed(() => {
    const rect = marquee.value;
    return rect ? base.value.filter(n => intersects(rect,n)).map(n => n.id) : [];
  });
  const marked = computed(() => new Set([...(marquee.value && !drag?.additive ? [] : host.selected), ...hits.value]));
  let drag: Drag | undefined;
  const point = (ev: MouseEvent) => {
    const rect = pane.value!.getBoundingClientRect();
    return {x:ev.clientX - rect.left, y:ev.clientY - rect.top};
  };
  const center = () => ({x:(camera.width ?? 0)/2, y:(camera.height ?? 0)/2});
  const focus = () => pane.value?.focus({preventScroll:true});
  const save = (patch: GraphState = {}) => change({...patch, view:{...camera}});
  function configure(patch: Partial<GraphOptions>) {
    change({options:{...settings.value, ...patch}});
    focus();
  }
  function zoom(factor: number, at = center()) {
    if (drag) return;
    Object.assign(camera, zoomAt(camera,at,factor));
    save();
  }
  function frame(ids?: string[], persist = true) {
    if (!camera.width || !camera.height || !base.value.length) return;
    const keys = ids && new Set(ids);
    const rect = keys ? bounds(base.value.filter(n => keys.has(n.id))) : extent();
    if (!rect.w || !rect.h) return;
    const next = fitGraph(camera.width,camera.height,rect,!!keys,minimap.value);
    Object.assign(camera, next, {fitted:!ids});
    if (persist) save();
  }
  function resize() {
    const width = pane.value?.clientWidth, height = pane.value?.clientHeight;
    if (!width || !height || drag) return;
    camera.x += (width - (camera.width ?? width))/2;
    camera.y += (height - (camera.height ?? height))/2;
    camera.width = width;
    camera.height = height;
    if (camera.fitted) frame(undefined,false);
  }
  function restore() {
    const v = host.state.view;
    if (finite(v) && Number.isFinite(v.scale) && v.scale > 0 && v.scale <= maxZoom) {
      Object.assign(camera, {fitted:false}, v);
      if (!Number.isFinite(camera.width)) camera.width = undefined;
      if (!Number.isFinite(camera.height)) camera.height = undefined;
    }
    resize();
  }
  const observer = new ResizeObserver(resize);
  watch(pane, (el,old) => {
    if (old) observer.unobserve(old);
    if (el) { observer.observe(el); restore(); }
  }, {flush:'post'});
  watch([base,minimap], () => { if (!drag && camera.fitted) frame(undefined,false); }, {flush:'post'});
  onBeforeUnmount(() => observer.disconnect());

  function commit(moved: ReturnType<typeof positions>, fitted = false) {
    camera.fitted = fitted;
    save({nodes:{...host.state.nodes, ...(host.tiled && positions(base.value)), ...moved}});
  }
  function arrangeNodes(mode: Arrangement | 'reset') {
    cancel();
    if (mode === 'reset') {
      camera.fitted = true;
      save({nodes:{}});
    } else {
      const targets = selected.value.length > 1 ? selected.value : mode === 'layers' ? base.value : [];
      if (targets.length < 2) return;
      commit(arrange(targets,host.edges,mode), mode === 'layers' || mode === 'column' || mode === 'row');
    }
    focus();
  }
  function place(w: number, h: number, near?: Point) {
    const result = insertion(base.value,w,h,viewport(camera),settings.value.snap ? settings.value.step : 0,near);
    change({nodes:{...host.state.nodes,...positions(base.value)}});
    return result;
  }
  function capture(ev: PointerEvent) {
    focus();
    const el = ev.currentTarget as Element;
    if (ev.isTrusted) el.setPointerCapture(ev.pointerId);
  }
  function start(ev: PointerEvent, node?: Box) {
    if (drag || (ev.button !== 0 && ev.button !== 1)) return;
    const additive = ev.ctrlKey || ev.metaKey || ev.shiftKey;
    let ids = selected.value.map(n => n.id);
    const initial = {pointer:ev.pointerId, start:point(ev), origin:{...camera}, moved:false, additive};
    if (node && ev.button === 0) {
      if (additive) {
        const remove = ids.includes(node.id);
        ids = remove ? ids.filter(id => id !== node.id) : [...ids,node.id];
        if (ids.length) select(ids);
        if (remove) return;
      } else if (!ids.includes(node.id) || ids.length === 1) {
        ids = [node.id];
        select(ids);
      }
      const keys = new Set(ids);
      drag = {...initial, ids, kind:'nodes', anchor:node, group:base.value.filter(n => keys.has(n.id))};
    } else {
      drag = {...initial, ids, kind:ev.button === 0 && (boxMode.value || additive) ? 'box' : 'pan'};
    }
    capture(ev);
  }
  function startMap(ev: PointerEvent, projection: Camera) {
    if (drag || ev.button !== 0) return;
    const rect = (ev.currentTarget as Element).getBoundingClientRect();
    const start = {x:ev.clientX, y:ev.clientY};
    const p = mapPoint(start,rect,projection), view = viewport(camera);
    const offset = contains(view,p) ? {x:p.x-view.x-view.w/2, y:p.y-view.y-view.h/2} : {x:0,y:0};
    // Freeze the map projection until release, even as the viewport moves.
    drag = {pointer:ev.pointerId, start, origin:{...camera}, moved:true, ids:[], additive:false, kind:'map', projection, offset, rect};
    capture(ev);
    move(ev);
  }
  function mapPoint(p: Point, rect: DOMRect, projection: Camera) {
    return world(projection, {x:(p.x-rect.left)*160/rect.width, y:(p.y-rect.top)*96/rect.height});
  }
  function move(ev: PointerEvent) {
    if (!drag || drag.pointer !== ev.pointerId) return;
    if (drag.kind === 'map') {
      const p = mapPoint({x:ev.clientX,y:ev.clientY},drag.rect,drag.projection);
      camera.x = center().x - (p.x-drag.offset.x)*camera.scale;
      camera.y = center().y - (p.y-drag.offset.y)*camera.scale;
      return;
    }
    const to = point(ev), dx = to.x-drag.start.x, dy = to.y-drag.start.y;
    if (!drag.moved && Math.hypot(dx,dy)<3) return;
    drag.moved = true;
    if (drag.kind === 'pan') {
      camera.x = drag.origin.x+dx;
      camera.y = drag.origin.y+dy;
    } else if (drag.kind === 'box') {
      const a = world(camera,drag.start), b = world(camera,to);
      marquee.value = {x:Math.min(a.x,b.x), y:Math.min(a.y,b.y), w:Math.abs(a.x-b.x), h:Math.abs(a.y-b.y)};
    } else if (drag.kind === 'nodes') {
      const step = settings.value.snap !== ev.altKey ? settings.value.step : 0;
      preview.value = moveGroup(drag.group,drag.anchor,{x:dx/camera.scale,y:dy/camera.scale},step);
    }
  }
  function finish(ev: PointerEvent) {
    if (!drag || drag.pointer !== ev.pointerId) return;
    if (drag.kind === 'map' && Math.hypot(ev.clientX-drag.start.x,ev.clientY-drag.start.y)<3) {
      drag.offset = {x:0,y:0};
    }
    move(ev);
    if (drag.kind === 'box') {
      const ids = drag.additive ? [...new Set([...drag.ids,...hits.value])] : hits.value;
      if (ids.length) select(ids);
    } else if (drag.kind === 'nodes') {
      if (preview.value) commit(preview.value);
      else if (!drag.additive && drag.ids.length > 1) select([drag.anchor.id]);
    } else if (drag.moved) {
      camera.fitted = false;
      save();
    }
    drag = undefined;
    cancel();
  }
  function cancel() {
    if (drag) Object.assign(camera,drag.origin);
    drag = undefined;
    marquee.value = undefined;
    preview.value = undefined;
    if (pane.value && (pane.value.clientWidth !== camera.width || pane.value.clientHeight !== camera.height)) resize();
  }
  return {pane, camera, settings, minimap, style, boxes, selected, transform, boxMode, marquee, marked,
    focus, point, configure, zoom, frame, arrangeNodes, place, start, startMap, move, finish, cancel};
}
