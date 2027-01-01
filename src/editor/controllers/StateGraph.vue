<script setup lang="ts">
import {array,read} from '../../../electron/serialization/values';
import {computed,nextTick,ref} from 'vue';
import {LButton,LIcon,LInput,LMenu,type MenuItem} from 'lattice-ui';
import {entries} from '../../../electron/platforms/bedrock/controllers/model';
import {presetFor} from '../../../electron/platforms/bedrock/controllers/preview';
import {t} from '../../../electron/i18n';
import NodeGraph from '../nodes/NodeGraph.vue';
import type {Connection,GraphHandle,GraphPort,Point} from '../nodes/types';
import type {ControllerEditor} from './editor';

const {editor:e}=defineProps<{editor:ControllerEditor}>();
const w=194, head=17, first=71, rowHeight=24;
function condition(expression:unknown){
  const text=String(expression??'1.0'),preset=presetFor(text);
  if(!preset)return text.replace(/\bquery\./gi,'q.').replace(/\bvariable\./gi,'v.');
  return t(`ac.${preset.key}`)+(['elapsed','speed'].includes(preset.key)?' '+preset.threshold:'');
}
const graph=ref<GraphHandle>();
const names=computed(()=>new Set(e.names));
const running=computed(()=>e.frame.name);
const taken=computed(()=>e.frame.edge&&JSON.stringify([e.frame.edge.name,e.frame.edge.index]));
const nodes=computed(()=>e.names.map(id=>{
  const state=e.states[id];
  const links=entries(state.transitions).map((row,i)=>({...row,label:condition(row.expression),port:'link-'+i,
    key:JSON.stringify([id,row.index,row.name])}));
  const actions=entries(state.animations).map(r=>r.name).join(' + ');
  const signal=read(state,'on_entry',0)??read(state,'on_exit',0);
  const detail=actions||(typeof signal==='string'?signal:'');
  const ports:GraphPort[]=[
    {id:'in',side:'in',y:head,label:t('ac.to')},
    {id:'new',side:'out',y:head,icon:'plus',class:'port',label:t('ac.dragEdge')},
  ];
  links.forEach((r,i)=>ports.push({id:r.port,side:'out',y:first+i*rowHeight,label:r.name,disabled:!r.simple,
    class:names.value.has(r.name)?'jack':'jack invalid'}));
  return {id,w,h:60+links.length*rowHeight,detail,links,ports,attrs:{'data-state':id},
    class:running.value===id?'running':''};
}));
const edges=computed(()=>nodes.value.flatMap(n=>n.links.map(r=>({
  id:r.key,from:n.id,out:r.port,to:r.name,index:r.index,simple:r.simple,
  attrs:{'data-edge':n.id+'-'+r.index},title:n.id+' → '+r.name+' / '+(r.expression??'1.0'),
  active:taken.value===JSON.stringify([n.id,r.index]),
}))));
type Edge=typeof edges.value[number];
const selectedEdge=computed(()=>edges.value.find(edge=>edge.from===e.name&&edge.index===e.edge)?.id??'');
function pick(edge?:Edge){
  if(edge)e.select(edge.from,edge.index);
  else if(e.edge>=0)e.select(e.name);
}
function rowFor(id:string,port:string){
  return nodes.value.find(n=>n.id===id)?.links.find(r=>r.port===port);
}
function validate({from,out,to}:Connection){
  if(e.locked||!names.value.has(from)||!names.value.has(to))return false;
  const rows=e.states[from].transitions;
  return out==='new'?rows===undefined||Array.isArray(rows):!!rowFor(from,out)?.simple;
}
function attach(request:Connection){
  if(!validate(request))return;
  const {from,out,to}=request,list=array(e.states[from].transitions);
  if(out==='new'){
    e.select(from,list?.length??0);
    e.row('transitions',{add:{[to]:'0.0'}});
  }else{
    const row=rowFor(from,out);
    if(!row?.simple||row.name===to)return;
    e.select(from,row.index);
    const raw=list[row.index];
    e.row('transitions',{index:row.index,value:typeof raw==='string'?to:{[to]:row.expression}});
  }
}
function canDisconnect(edge:Edge){
  return !e.locked&&edge.simple&&edge.from===e.name&&edge.index===e.edge;
}
const menu=ref<InstanceType<typeof LMenu>>();
const context=ref<{node?:string;index?:number;pos:Point}>({pos:{x:0,y:0}});
const search=ref(false),query=ref(''),searchBox=ref<HTMLElement>();
const matches=computed(()=>{
  const q=query.value.trim().toLowerCase();
  const rank=(id:string)=>id===q?0:id.startsWith(q)?1:id.includes(q)?2:3;
  return nodes.value.filter(n=>(n.id+' '+n.detail+' '+n.links.map(r=>r.expression).join(' ')).toLowerCase().includes(q))
    .sort((a,b)=>rank(a.id.toLowerCase())-rank(b.id.toLowerCase()));
});
function escape(){graph.value?.cancel();search.value=false;query.value='';if(e.name)e.select(e.name);}
function find(){
  graph.value?.cancel();search.value=true;query.value='';
  void nextTick(()=>searchBox.value?.querySelector('input')?.focus());
}
function locate(key:string){
  if(!names.value.has(key))return;
  e.select(key);graph.value?.frame([key]);search.value=false;query.value='';graph.value?.focus();
}
function create(pos?:Point){
  if(e.locked||!graph.value)return;
  graph.value.cancel();
  e.create(graph.value.place(w,60,pos));
  void nextTick(()=>{
    graph.value?.frame();
    const input=document.querySelector<HTMLInputElement>('[data-ac-name] input');
    input?.focus();input?.select();
  });
}
function popup(ev:MouseEvent,pos:Point,node?:{id:string}){
  search.value=false;
  if(node&&(!e.chosen.includes(node.id)||e.edge>=0))e.select(node.id);
  context.value={node:node?.id,pos};
  menu.value?.openAt(ev,ev.currentTarget as HTMLElement);
}
function popupRow(ev:MouseEvent,id:string,index:number){
  graph.value?.cancel();
  e.select(id,index);
  context.value={node:id,index,pos:{x:0,y:0}};
  menu.value?.openAt(ev,ev.currentTarget as HTMLElement);
}
const menuItems=computed<MenuItem[]>(()=>{
  const {node,index}=context.value;
  if(index!==undefined)return [{id:'cut',label:t('ac.disconnect'),icon:'unlink',disabled:e.locked,shortcut:'Delete'}];
  return [
    {id:'new',label:t('ac.add'),icon:'plus',shortcut:'Shift+A',disabled:e.locked},
    {id:'find',label:t('ac.search'),icon:'search'},
    ...(node ? [{id:'rename',label:t('library.rename'),icon:'text' as const,disabled:e.locked||e.chosen.length>1},
      {id:'first',label:t('ac.setStart'),icon:'star' as const,disabled:e.locked||node===e.start},
      {id:'enter',label:t('ac.enter'),icon:'eye' as const},
      {id:'delete',label:t('library.delete'),shortcut:'Delete',icon:'trash' as const,disabled:e.locked||e.chosen.length===e.names.length}]
      :[{id:'all',label:t('ac.selectAll'),shortcut:'Ctrl+A'},{id:'fit',label:t('ac.fit'),icon:'reset' as const,shortcut:'Home'}])
  ];
});
function perform(action:string){
  const {node,pos}=context.value;
  if(action==='new')create(pos);
  if(action==='cut')e.disconnect();
  if(action==='delete')e.removeStates();
  if(action==='all')e.action('selectAll');
  if(action==='first'&&node)e.field(['initial_state'],node);
  if(action==='enter'&&node)e.enter(node);
  if(action==='find')find();
  if(action==='fit')graph.value?.frame();
  if(action==='rename'&&node)void nextTick(()=>{
    const input=document.querySelector<HTMLInputElement>('[data-ac-name] input');
    input?.focus();input?.select();
  });
}
function shortcut(ev:KeyboardEvent){
  if(ev.key==='Escape')escape();
  else if(ev.key==='Delete'||ev.key==='Backspace')e.action('delete');
  else if(ev.code==='KeyA'&&ev.shiftKey)create();
  else if(ev.code==='KeyF'||ev.key==='/')find();
  else return;
  ev.preventDefault();ev.stopPropagation();
}
</script>
<template>
  <NodeGraph ref="graph" class="controller-graph" pane-class="state-graph" node-class="state-node"
    :label="t('ac.graph')" :nodes="nodes" :edges="edges" :selected="e.chosen" :selected-edge="selectedEdge"
    :state="e.prefs" tiled :revision="e.controller" :locked="e.locked" :validate="validate" :can-disconnect="canDisconnect"
    @change="e.persist" @select="e.selectMany" @activate="e.enter($event.id)" @edge="pick"
    @begin="(id,port)=>e.select(id,rowFor(id,port)?.index)" @connect="attach" @disconnect="e.disconnect($event.index)"
    @interact="search=false" @shortcut="shortcut" @context="popup">
    <template #tools>
      <LButton data-ac-new icon="plus" variant="subtle" icon-only :label="t('ac.add')" :disabled="e.locked" @click="create()"/>
      <LButton data-ac-search icon="search" variant="subtle" icon-only :label="t('ac.search')" @click="find"/>
      <span class="count" v-if="e.chosen.length>1" :title="t('ac.multiple',{count:e.chosen.length})">×{{ e.chosen.length }}</span>
    </template>
    <template #node="{node,hot}">
      <button class="body" data-graph-handle :title="node.id">
        <strong><i v-if="node.id===e.frame.name" :title="t('ac.runningState')"/><b>{{ node.id }}</b>
          <LIcon v-if="node.id===e.start" name="star" :title="t('ac.start')"/>
        </strong>
        <small :title="node.detail">{{ node.detail||(e.side==='rp'?t('ac.empty'):node.links.length+' '+t('ac.edges')) }}</small>
      </button>
      <div v-for="r in node.links" :key="r.key" class="socket-row" :data-link-index="r.index"
        :class="{hot:hot?.id===r.key,taken:e.frame.edge?.name===node.id&&e.frame.edge?.index===r.index,invalid:!names.has(r.name)}"
        :title="r.name+' / '+(r.expression??'1.0')" @pointerdown.stop @dblclick.stop
        @click.stop="e.select(node.id,r.index)" @contextmenu.prevent.stop="popupRow($event,node.id,r.index)">
        <em>{{ r.index+1 }}</em><span>{{ r.label }}</span><LIcon name="chevronRight"/>
      </div>
    </template>
    <template #overlay>
      <div v-if="search" ref="searchBox" class="find-state" @pointerdown.stop @keydown.stop @keydown.esc="escape">
        <LInput icon="search" v-model="query" :label="t('ac.search')" :placeholder="t('ac.search')" @keydown.enter.prevent="matches.length&&locate(matches[0].id)"/>
        <button v-for="n in matches" :data-find="n.id" :key="n.id" @click="locate(n.id)">{{ n.id }}</button>
      </div>
      <LMenu ref="menu" :items="menuItems" :label="t('ac.graph')" @select="perform"><template #trigger><span hidden/></template></LMenu>
    </template>
  </NodeGraph>
</template>
<style scoped src="./state-graph.css"></style>
