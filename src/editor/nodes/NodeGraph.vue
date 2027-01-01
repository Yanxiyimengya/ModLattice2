<script setup lang="ts" generic="N extends GraphNode, E extends GraphEdge">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { LIcon, LMenu } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import { bounds, world } from './geometry';
import { portsFor, routeEdges } from './routes';
import { useNodeCanvas } from './useNodeCanvas';
import { useConnections } from './useConnections';
import GraphToolbar from './GraphToolbar.vue';
import GraphMinimap from './GraphMinimap.vue';
import type { Box, Connection, GraphEdge, GraphNode, GraphPort, GraphState, Point, Rect } from './types';

const props = defineProps<{
  label: string; nodes: N[]; edges: E[]; selected: string[]; state: GraphState;
  selectedEdge?: string; revision?: unknown; locked?: boolean;
  validate?: (request: Connection) => boolean | string;
  canDisconnect?: (edge: E) => boolean;
  disconnectLabel?: string;
  tiled?: boolean; paneClass?: string; nodeClass?: string;
}>();
const emit = defineEmits<{
  change: [patch: GraphState]; select: [ids: string[]]; activate: [node: N];
  edge: [edge: E | undefined]; begin: [id: string, port: string]; connect: [request: Connection]; disconnect: [edge: E];
  context: [event: MouseEvent, pos: Point, node?: N]; shortcut: [event: KeyboardEvent]; interact: [];
}>();
const marker = 'arrow-' + useId();
const localEdge = ref(''), hoveredNode = ref(''), hoveredEdge = ref('');
const menu = ref<InstanceType<typeof LMenu>>();
const ports = computed(() => portsFor(props.nodes,props.edges));
const canvas = useNodeCanvas<N>(props, select, patch => emit('change',patch), graphBounds);
const {pane,camera,boxes,settings,style,minimap,transform,boxMode,marquee,marked,selected,point,focus,frame,place} = canvas;
const routes = computed(() => routeEdges(boxes.value,props.edges,ports.value));
function graphBounds(): Rect { return bounds([...boxes.value,...routes.value]); }
const wire = useConnections(props,pane,camera,boxes,ports,point,(id,port) => {
  pickEdge();
  emit('begin',id,port);
}, request => emit('connect',request));
const {draft,line,hover,candidate,valid,warning} = wire;
const edgeMap = computed(() => new Map(props.edges.map(edge => [edge.id,edge])));
const picked = computed(() => edgeMap.value.get(props.selectedEdge ?? localEdge.value));
const hot = computed(() => edgeMap.value.get(hoveredEdge.value) ?? picked.value);
const cutLabel = computed(() => picked.value && !props.locked && props.canDisconnect?.(picked.value)
  ? props.disconnectLabel ?? t('graph.disconnect') : undefined);
watch(edgeMap, map => {
  if (!map.has(localEdge.value)) localEdge.value = '';
  if (!map.has(hoveredEdge.value)) hoveredEdge.value = '';
});
watch(() => props.revision, () => { canvas.cancel(); localEdge.value = ''; });
function cancel() { canvas.cancel(); wire.cancel(); }
onMounted(() => window.addEventListener('blur',cancel));
onBeforeUnmount(() => window.removeEventListener('blur',cancel));

function pickEdge(edge?: E) {
  if (edge || picked.value) emit('edge',edge);
  localEdge.value = edge?.id ?? '';
}
function select(ids: string[]) {
  pickEdge();
  emit('select',ids);
}
function disconnect() {
  const edge = picked.value;
  if (edge && cutLabel.value) {
    cancel();
    emit('disconnect',edge);
    localEdge.value = '';
    focus();
  }
}
function fitSelection(selection = false) {
  cancel();
  frame(selection ? selected.value.map(n => n.id) : undefined);
  focus();
}
function shortcut(ev: KeyboardEvent) {
  if (ev.isComposing || ev.defaultPrevented || (ev.target as Element).closest('input,textarea,select,[contenteditable=true]')) return;
  if (ev.key === 'Escape') {
    cancel(); pickEdge(); emit('shortcut',ev);
  } else if (ev.key === 'Home') fitSelection(ev.shiftKey);
  else if (ev.code === 'KeyA' && (ev.ctrlKey || ev.metaKey)) {
    cancel(); select(props.nodes.map(n => n.id));
  } else if (ev.key === 'Delete' || ev.key === 'Backspace') {
    if (draft.value) cancel();
    else if (picked.value) disconnect();
    else emit('shortcut',ev);
  } else { emit('shortcut',ev); return; }
  ev.preventDefault();
  ev.stopPropagation();
}
function down(ev: PointerEvent, node?: N & Box) {
  if (ev.button === 2) return;
  emit('interact');
  if (draft.value && node && ev.button === 0) return wire.attach(node.id);
  wire.cancel();
  if (!node) pickEdge();
  canvas.start(ev,node);
}
// A row, input or embedded button may own left clicks. Middle-drag is always
// canvas navigation, including when zoom puts a single row under the cursor.
function middleDown(ev: PointerEvent) {
  if (ev.button !== 1) return;
  ev.preventDefault();
  ev.stopPropagation();
  down(ev);
}
function click(ev: MouseEvent, node: N) {
  // Native keyboard activation and assistive click events have no pointer sequence.
  if (ev.detail || (ev.target as Element).closest('[data-graph-port]')) return;
  if (draft.value) { ev.stopPropagation(); wire.attach(node.id); }
  else if ((ev.target as Element).closest('[data-graph-handle]')) select([node.id]);
}
function edgeDown(ev: PointerEvent, edge: E) {
  if (ev.button !== 0) return;
  cancel(); focus(); pickEdge(edge); emit('interact');
}
function popup(ev: MouseEvent, node?: N, edge?: E) {
  cancel();
  if (edge) {
    pickEdge(edge);
    if (props.canDisconnect) menu.value?.openAt(ev,pane.value);
  } else emit('context',ev,world(camera,point(ev)),node);
}
function wheel(ev: WheelEvent) {
  const amount = ev.deltaY * (ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? pane.value!.clientHeight : 1);
  if (amount) canvas.zoom(Math.exp(-.0016*amount),point(ev));
  if (draft.value) wire.move(ev);
}
function portClasses(id: string, port: GraphPort) {
  const output = port.side === 'out', edge = hot.value;
  const linked = edge && (output ? edge.from === id && (edge.out ?? 'out') === port.id
    : edge.to === id && (edge.input ?? 'in') === port.id);
  const armed = output ? draft.value?.from === id && draft.value.out === port.id
    : hover.value === id && (!candidate.value || candidate.value === port.id);
  return [port.class, {linked, armed, invalid:armed && !output && !valid, icon:port.icon}];
}
function portDown(ev: PointerEvent, id: string, port: GraphPort) {
  if (ev.button !== 0) return;
  emit('interact');
  wire.start(id,port,ev);
}
function lost(ev: PointerEvent) {
  if (draft.value?.pointer === ev.pointerId) wire.cancel();
  canvas.cancel();
}
defineExpose({frame,focus,cancel,place});
</script>

<template>
  <div class="node-graph" :data-graph="!validate ? 'references' : locked ? 'locked' : 'editable'">
    <GraphToolbar :settings="settings" :scale="camera.scale" :minimap="minimap" :box-mode="boxMode"
      :total="nodes.length" :count="selected.length" :disconnect="cutLabel"
      @configure="canvas.configure" @box="cancel();boxMode=!boxMode;focus()" @zoom="canvas.zoom($event);focus()"
      @frame="fitSelection" @arrange="cancel();canvas.arrangeNodes($event)" @disconnect="disconnect">
      <slot name="tools"/>
    </GraphToolbar>
    <div ref="pane" class="graph-pane" tabindex="0" :aria-label="label" :data-grid="settings.grid" :style="style"
      :class="[paneClass,{connecting:draft,boxing:boxMode}]" @keydown="shortcut" @contextmenu.prevent.stop="popup($event)"
      @pointerdown.capture="middleDown" @pointerdown="down($event)" @pointermove="draft?wire.move($event):canvas.move($event)"
      @pointerup="draft?wire.finish($event):canvas.finish($event)" @pointercancel="cancel" @lostpointercapture="lost" @wheel.prevent="wheel">
      <div class="plane" :style="{transform}">
        <svg class="graph-edges" width="1" height="1" overflow="visible">
          <defs>
            <marker :id="marker" markerWidth="8" markerHeight="8" refX="14" refY="4" orient="auto" markerUnits="userSpaceOnUse">
              <path d="M0 0L8 4L0 8Z" fill="context-stroke"/>
            </marker>
          </defs>
          <g v-for="{edge,d,label:at} in routes" :key="edge.id" v-bind="edge.attrs" :data-graph-edge="edge.id"
            :class="[edge.tone,{chosen:picked?.id===edge.id,hot:hoveredEdge===edge.id,dashed:edge.dashed,active:edge.active,
              origin:marked.has(edge.from),dim:hoveredNode&&hoveredNode!==edge.from&&hoveredNode!==edge.to&&!marked.has(edge.from)&&!marked.has(edge.to)}]"
            @pointerenter="hoveredEdge=edge.id" @pointerleave="hoveredEdge=''" @pointerdown.stop="edgeDown($event,edge)"
            @contextmenu.prevent.stop="popup($event,undefined,edge)">
            <title>{{ edge.title ?? edge.from+' → '+edge.to }}</title>
            <path class="hit" :d="d"/>
            <path class="wire" :d="d" :marker-end="'url(#'+marker+')'"/>
            <text v-if="edge.tag" text-anchor="middle" :x="at.x" :y="at.y">{{ edge.tag }}</text>
          </g>
          <path v-if="line" :d="line" class="wire draft" :class="{rejected:hover&&!valid}" :marker-end="'url(#'+marker+')'"/>
        </svg>
        <div v-for="n in boxes" :key="n.id" class="graph-node" v-bind="n.attrs" :data-graph-node="n.id"
          :class="[nodeClass,n.class,{selected:marked.has(n.id),target:draft?hover===n.id&&valid:hot?.to===n.id,
            rejected:hover===n.id&&!valid,source:hot?.from===n.id}]"
          :style="{left:n.x+'px',top:n.y+'px',width:n.w+'px',height:n.h+'px'}"
          @pointerdown.stop="down($event,n)" @pointerenter="hoveredNode=n.id" @pointerleave="hoveredNode=''"
          @contextmenu.prevent.stop="popup($event,n)" @dblclick.stop="!draft&&emit('activate',n)" @click.capture="click($event,n)">
          <button v-for="p in ports.get(n.id)" :key="p.id" type="button" class="graph-port" :class="portClasses(n.id,p)"
            :data-graph-port="p.id" :data-side="p.side" v-bind="p.attrs" :style="{top:(p.y??n.h/2)+'px'}"
            :title="p.label??(!validate?t('graph.readonly'):undefined)" :aria-label="p.label"
            :disabled="!validate||locked||p.disabled||(p.side==='in'&&!draft)" @pointerdown.stop="portDown($event,n.id,p)"
            @click.stop="!$event.detail&&wire.start(n.id,p)" @dblclick.stop>
            <LIcon v-if="p.icon" :name="p.icon"/>
          </button>
          <slot name="node" :node="n" :hot="hot" :chosen="marked.has(n.id)"/>
        </div>
        <div v-if="marquee" class="graph-marquee" :style="{left:marquee.x+'px',top:marquee.y+'px',width:marquee.w+'px',height:marquee.h+'px'}"/>
      </div>
      <GraphMinimap v-if="minimap&&boxes.length" :boxes="boxes" :routes="routes" :camera="camera" :marked="marked"
        @navigate="(event,projection)=>{wire.cancel();canvas.startMap(event,projection)}"/>
      <slot name="overlay"/>
      <span v-if="draft||warning" class="graph-tip" role="status">{{ warning||t('graph.target') }}</span>
      <LMenu v-if="canDisconnect" ref="menu" :label="label" :items="[{id:'cut',label:disconnectLabel??t('graph.disconnect'),icon:'unlink',disabled:!cutLabel,shortcut:'Delete'}]" @select="disconnect">
        <template #trigger><span hidden/></template>
      </LMenu>
    </div>
  </div>
</template>
<style scoped src="./graph.css"></style>
