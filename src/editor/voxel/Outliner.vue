<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { LButton, LIcon, LInput } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import type { ModelEditor } from './editor';
import { keyOf, type Part } from './model';
import ToolButton from './ToolButton.vue';

const {editor:m}=defineProps<{editor:ModelEditor}>();
const folded=ref(new Set<number>()),filter=ref(''),tree=ref<HTMLElement>(),scroll=ref(0);
const dragging=ref<Part>(),over=ref<number>();
const chosen=computed(()=>new Set(m.selection.map(keyOf)));
const height=25;
const rows=computed(()=>{
  const index=m.model, result:(Part&{depth:number;label:string;expandable:boolean})[]=[];
  if (!index)return result;
  const query=filter.value.trim().toLowerCase();
  function append(i:number) {
    const b=index!.bones[i],depth=index!.depth[i],children=index!.children[i];
    if(!query || b.name.toLowerCase().includes(query)) {
      result.push({bone:i,depth,label:b.name,expandable:!!(children.length||b.cubes?.length)});
      if(folded.value.has(i))return;
      b.cubes?.forEach((c,j)=>result.push({bone:i,cube:j,depth:depth+1,
        label:t('voxel.cube')+' '+(j+1)+'    '+c.size.join('×'),expandable:false}));
    }
    children.forEach(append);
  }
  index.roots.forEach(append);
  return result;
});
const first=computed(()=>Math.max(0,Math.floor(scroll.value/height)-3));
const visible=computed(()=>rows.value.slice(first.value,first.value+20));
function fold(i:number) {if(folded.value.has(i))folded.value.delete(i);else folded.value.add(i);}
function drop(target:number) {
  if(dragging.value)m.move(dragging.value,target);
  dragging.value=undefined; over.value=undefined;
}
function select(p:Part,e:MouseEvent){m.pick({bone:p.bone,cube:p.cube},e.ctrlKey||e.metaKey||e.shiftKey);}
function navigate(event:KeyboardEvent){
  const index=rows.value.findIndex(p=>m.selected&&keyOf(p)===keyOf(m.selected));
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){
    const next=rows.value[Math.max(0,Math.min(rows.value.length-1,index+(event.key==='ArrowDown'?1:-1)))];
    if(next)m.pick({bone:next.bone,cube:next.cube});
  }else if(m.selected&&event.key==='ArrowLeft')folded.value.add(m.selected.bone);
  else if(m.selected&&event.key==='ArrowRight')folded.value.delete(m.selected.bone);
  else return;
  event.preventDefault();
}
watch(()=>m.id,()=>{folded.value.clear();filter.value='';});
watch(()=>m.selected,async p=>{
  if(!p||!m.model)return;
  if(filter.value&&!m.model.bones[p.bone]?.name.toLowerCase().includes(filter.value.toLowerCase()))filter.value='';
  for(let i=p.cube===undefined?m.model.parents[p.bone]:p.bone;i>=0;i=m.model.parents[i])folded.value.delete(i);
  await nextTick();
  const el=tree.value, i=rows.value.findIndex(row=>keyOf(row)===keyOf(p));
  if(el&&i>=0) {
    const y=i*height;
    if(y<el.scrollTop)el.scrollTop=y;
    else if(y+height>el.scrollTop+el.clientHeight)el.scrollTop=y+height-el.clientHeight;
  }
});
</script>
<template>
  <section class="outliner" :aria-label="t('voxel.outliner')">
    <div class="line">
      <LInput v-if="(m.model?.bones.length??0)>5" v-model="filter" type="search" icon="search" :label="t('voxel.search')" :placeholder="t('voxel.search')"/>
      <span v-else class="title">{{t('voxel.outliner')}}</span>
      <ToolButton name="addCube" :label="t('voxel.addCube')+' · N'" :disabled="m.locked" @click="m.addCube"/>
      <ToolButton name="addBone" :label="t('voxel.addBone')+' · Shift+N'" :disabled="m.locked" @click="m.addBone"/>
      <LButton icon-only variant="subtle" icon="copy" data-duplicate :label="t('voxel.duplicate')" :title="t('voxel.duplicate')+' · Ctrl+D'" :disabled="m.blocked" @click="m.action('duplicate')"/>
      <ToolButton name="mirror" :label="t('voxel.mirror')" :disabled="m.blocked||!m.cube" @click="m.mirror()"/>
      <LButton icon-only variant="subtle" icon="trash" data-remove-part :label="t('common.delete')" :title="t('common.delete')" :disabled="m.blocked" @click="m.action('delete')"/>
    </div>
    <div ref="tree" class="tree" role="tree" tabindex="0" :aria-label="t('voxel.outliner')" aria-multiselectable="true"
      @scroll="scroll=tree!.scrollTop" @keydown="navigate" @click.self="m.pick()">
      <div :style="{height:rows.length*height+'px'}" @click.self="m.pick()">
        <div :style="{transform:'translateY('+first*height+'px)'}">
          <div v-for="p in visible" :key="keyOf(p)" class="row" role="treeitem" :aria-level="p.depth+1"
            :aria-selected="chosen.has(keyOf(p))" :aria-expanded="p.expandable?!folded.has(p.bone):undefined"
            :data-part="keyOf(p)" :class="{dim:m.isHidden(p),target:over===p.bone&&p.cube===undefined}"
            :style="{paddingLeft:Math.min(8,p.depth)*12+'px'}"
            :draggable="!m.locked&&!m.isFrozen(p)" @dragstart.stop="dragging=p" @dragend="dragging=undefined;over=undefined"
            @dragover="dragging&&($event.preventDefault(),over=p.bone)" @drop.stop.prevent="drop(p.bone)"
            @click="select(p,$event)" @dblclick="p.expandable&&fold(p.bone)">
            <LButton v-if="p.expandable" variant="subtle" icon-only :icon="folded.has(p.bone)?'chevronRight':'chevronDown'" :label="t('motion.fold')" @click.stop="fold(p.bone)"/>
            <i v-else/>
            <LIcon :name="p.cube===undefined?'layers':'vector3'"/>
            <span :title="p.label">{{p.label}}</span>
            <div class="flags" @click.stop @dblclick.stop>
              <ToolButton :name="m.isFrozen(p)?'lock':'unlock'" :label="t(m.isFrozen(p)?'voxel.unlock':'voxel.lock')" :active="m.isFrozen(p)" @click="m.toggle(p,true)"/>
              <ToolButton :name="m.isHidden(p)?'hidden':'visible'" :label="t(m.isHidden(p)?'voxel.show':'voxel.hide')" @click="m.toggle(p)"/>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped>
.outliner {--l-control-h:24px;--tool-size:25px; margin:7px 0;border:1px solid var(--l-line);border-radius:5px;background:var(--canvas);overflow:hidden;}
.line,.row,.flags {display:flex;align-items:center;}
.line {background:var(--strip);padding:3px 4px;gap:1px;flex-wrap:wrap;}
.line :deep(.l-field),.title,.row > span {flex:1;min-width:0;}
.line :deep(.l-field) {flex-basis:74px;}
.title {padding-left:4px;font-weight:550;}
.line :deep(.l-button--icon) {flex:none;padding:0;width:25px;height:25px;}
.tree {height:clamp(100px,16vh,200px);resize:vertical;min-height:75px;max-height:390px;overflow:auto;scrollbar-gutter:stable;overscroll-behavior:contain;}
.row {height:25px;cursor:default;--tool-size:21px;user-select:none;font-size:12px;}
.row i,.row > :deep(.l-button--icon) {flex:0 0 21px;min-width:0;height:21px;padding:0;}
.row > :deep(.l-icon) {width:14px;height:14px;flex:none;color:var(--l-text-2);}
.row > span {margin-inline:6px 2px;white-space:pre;overflow:hidden;text-overflow:ellipsis;}
.flags {color:var(--l-text-2);}
.row:not(:hover,:focus-within) .flags :deep([data-voxel=unlock]) {opacity:0;}
.row:hover {background:var(--l-line);}
.row[aria-selected=true] {color:var(--l-accent);background:color-mix(in srgb,var(--l-accent) 14%,transparent);box-shadow:inset 2px 0 var(--l-accent);}
.row.target {outline:1px solid var(--l-accent);outline-offset:-1px;}
.dim {opacity:.52;}
</style>
