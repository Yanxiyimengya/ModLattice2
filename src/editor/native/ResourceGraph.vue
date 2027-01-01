<script lang="ts">
import type { GraphNode } from '../nodes/types';
import type { NativeKind } from '../../../electron/platforms/bedrock/native/registry';

export interface ResourceNode extends GraphNode {
  kind: NativeKind | 'missing' | 'empty' | 'vanilla';
  label: string;
  sub: string;
  path?: string;
  badge?: string;
  depth: number;
  root?: boolean;
  shared?: number;
  issue?: boolean;
  cycle?: boolean;
}
</script>
<script setup lang="ts">
import { computed, watch } from 'vue';
import { LButton, LIcon } from 'lattice-ui';
import { icons } from '../libraryTree';
import NodeGraph from '../nodes/NodeGraph.vue';
import type { GraphEdge } from '../nodes/types';
import { labels } from '../world/labels';
import type { NativeEditor } from './editor';

const props = defineProps<{editor:NativeEditor; nodes:ResourceNode[]; edges:GraphEdge[]; pipeline?:boolean}>();
const emit = defineEmits<{open:[path:string]}>();
const e = props.editor, workspace = e.generation!, l = computed(labels);
const nodes = computed(() => props.nodes.map(n => ({...n,
  class:[n.kind, n.root && 'root', (n.cycle || n.issue || n.kind==='missing') && 'issue'].filter(Boolean).join(' '),
  attrs:{[props.pipeline?'data-pipeline-node':'data-network-node']:n.id},
})));
function select(ids: string[]) {
  workspace.selectedIds = ids;
  const hit = props.nodes.find(n => n.id === ids.at(-1));
  if (hit?.path) e.inspectLinked(hit.path);
}
watch(() => e.linkedPath, path => {
  if (e.generation !== workspace) return;
  const id = path || e.path;
  if (!workspace.selectedIds.includes(id)) workspace.selectedIds = [id];
});
function open(node: ResourceNode) {
  if (node.path && node.path !== e.path) emit('open',node.path);
}
</script>
<template>
  <NodeGraph :label="pipeline?l.featurePipeline:l.network" :nodes="nodes" :edges="edges" :state="workspace.graph"
    node-class="resource-node" :selected="workspace.selectedIds"
    @select="select" @activate="open" @change="Object.assign(workspace.graph,$event)">
    <template #tools><slot name="tools"/></template>
    <template #node="{node}">
      <span class="accent"/>
      <LIcon v-if="node.kind==='missing'||node.kind==='empty'" :name="node.kind==='missing'?'alert':'close'"/>
      <LIcon v-else :name="icons[node.kind==='vanilla'?'feature':node.kind]"/>
      <div class="meta">
        <strong>
          <span :title="node.sub">{{ node.label }}</span>
          <i v-if="node.path&&e.isDirtyPath(node.path)" class="dirty" :title="l.dirty"/>
          <em v-if="node.shared" :title="l.featureShared.replace('{count}',String(node.shared))">×{{ node.shared }}</em>
        </strong>
        <small v-if="node.badge" :title="node.sub">{{ node.badge }}</small>
        <code v-else :title="node.path??node.sub">{{ node.sub }}</code>
      </div>
      <LButton v-if="node.path&&!node.root" icon="arrowUpRight" icon-only variant="subtle"
        :label="l.linkedOpen" @pointerdown.stop @click.stop="open(node)" @dblclick.stop/>
    </template>
    <template #overlay><slot name="overlay"/></template>
  </NodeGraph>
</template>
<style scoped>
:deep(.resource-node){display:flex;align-items:center;gap:8px;padding:7px 10px 7px 14px;--band:var(--l-accent)}
:deep(.resource-node.root){font-weight:600;--graph-node:color-mix(in srgb,var(--l-accent) 7%,var(--l-surface))}
:deep(.resource-node:is(.empty,.vanilla)){outline-style:dashed;--band:var(--l-line);opacity:.82}
:deep(.resource-node:is(.structureSet,.feature)){--band:#7ea6ff}
:deep(.resource-node:is(.featureRule,.structure)){--band:#52c7a5}
:deep(.resource-node.templatePool){--band:#c58aff}
:deep(.resource-node.processorList){--band:#f0a85a}
:deep(.resource-node.issue){--band:var(--l-accent-amber)}
:deep(.resource-node.issue:not(.selected,.target)){outline-color:var(--band)}
.accent{position:absolute;left:0;top:6px;bottom:6px;width:3px;border-radius:0 3px 3px 0;background:var(--band)}
.l-icon{flex:none;color:var(--band)}
.meta{display:grid;min-width:0;flex:1;gap:2px}
.meta strong{display:flex;align-items:center;gap:5px;font-size:12px;font-weight:600;min-width:0}
.meta strong span,.meta small,.meta code{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.meta small,.meta code{font-size:11px;color:var(--l-text-2)}
.meta code{font-family:var(--l-mono)}
.dirty{width:6px;height:6px;border-radius:50%;background:var(--l-accent);flex:none}
em{font:600 10px var(--l-mono);color:var(--l-accent);padding:0 4px;border-radius:4px;background:var(--l-accent-soft);flex:none}
</style>
