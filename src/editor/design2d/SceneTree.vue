<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {LTree,type TreeMove,type TreeNode,type TreeRenameOptions} from 'lattice-ui';
import type {Layer} from '../../../electron/design2d/scene';
const p=defineProps<{roots:Layer[];selected?:string;rename?:TreeRenameOptions;locked:boolean;isLocked?:(id:string)=>boolean;label:string;icon:(node:Layer)=>TreeNode['icon']}>();
const emit=defineEmits<{select:[id:string];move:[id:string,parent:string,index:number];context:[event:MouseEvent,id?:string]}>();
const widget=ref<InstanceType<typeof LTree>>();
defineExpose({widget});
const tree=computed(()=>{
  const layers=new Map<string,Layer>();
  function row(n:Layer):TreeNode{
    layers.set(n.id,n);
    return {id:n.id,label:n.name,icon:p.icon(n),kind:n.container||n.children.length?'folder':'file',children:n.children.map(row)};
  }
  const rows=p.roots.map(row);
  return {rows,layers};
});
const expanded=ref<string[]>([]);
// A linked component may resolve after selection. Open the selected branch
// once its children arrive and keep the user's other expansion choices.
watch([()=>p.selected,()=>tree.value.layers.get(p.selected??'')?.children.length],([id])=>{
  const next=new Set(expanded.value);
  if(!next.size)for(const root of p.roots)next.add(root.id);
  let n=tree.value.layers.get(id??'');
  if(n?.children.length)next.add(n.id);
  while(n?.parent){next.add(n.parent);n=tree.value.layers.get(n.parent)}
  expanded.value=[...next];
},{immediate:true});
function movable(n:TreeNode){
  const l=tree.value.layers.get(n.id);
  return !p.locked&&!!l?.parent&&!l.readOnly&&!p.isLocked?.(n.id);
}
function destination({source,target,insert}:TreeMove){
  const child=tree.value.layers.get(source.id),owner=tree.value.layers.get(target?.id??'');
  if(!child||!owner?.container||owner.readOnly||!movable(source)||insert?.id===child.id)return;
  if(owner.children.some(n=>n.readOnly))return;
  for(let n:Layer|undefined=owner;n;n=tree.value.layers.get(n.parent))if(n===child)return;
  const rest=owner.children.filter(n=>n!==child);
  if(rest.some(n=>n.name===child.name))return;
  const index=insert?rest.findIndex(n=>n.id===insert.id):rest.length;
  if(index>=0)return {parent:owner.id,index:index+Number(insert?.side==='after')};
}
function move(m:TreeMove){
  const dest=destination(m);
  if(dest)emit('move',m.source.id,dest.parent,dest.index);
}
</script>
<template>
  <LTree ref="widget" class="design-tree" :label="label" :nodes="tree.rows" :model-value="selected" v-model:expanded="expanded" :row-height="27"
         :rename="locked ? undefined : rename"
         @node-contextmenu="(event,node)=>emit('context',event,node?.id)"
         :movable="movable" :reorderable="!locked" :can-drop="m=>!!destination(m)" @node-drop="move"
         @update:model-value="$event&&emit('select',$event)" :row-attrs="n=>({'data-layer':n.id,title:n.label})">
    <template #default="{node}"><slot name="label" :node="node"><span>{{ node.label }}</span></slot></template>
    <template #trailing="{node,editing}">
      <slot v-if="!editing&&tree.layers.has(node.id)" name="actions" :node="tree.layers.get(node.id)!"/>
    </template>
  </LTree>
</template>
<style scoped>
.design-tree{min-height:0;flex:1;overflow:auto}
</style>
