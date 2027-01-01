<script setup lang="ts">
import { record, read as field } from '../../../electron/serialization/values';
import {computed,ref,watch} from 'vue';
import {t} from '../../../electron/i18n';
import {writableScene} from '../../../electron/platforms/bedrock/native/dialogue';
import {list,obj} from '../../../electron/platforms/bedrock/native/check';
import NodeGraph from '../nodes/NodeGraph.vue';
import type {Connection,GraphHandle,GraphPort} from '../nodes/types';
import {words,sceneText} from './quest';
import type {NativeEditor} from './editor';

const {editor:e}=defineProps<{editor:NativeEditor}>();
const emit=defineEmits<{choose:[index:number,button?:number]}>();
const l=computed(words),scenes=computed(()=>list(e.data?.body?.scenes).map(record));
const graph=ref<GraphHandle>(), workspace=e.generation!;
const selected=computed(()=>e.focus[0]==='buttons'?e.focus[1]:-1);
const index=computed(()=>{
  const map=new Map<string,number>();
  scenes.value.forEach((s,i)=>{if(typeof s?.scene_tag==='string')map.set(s.scene_tag,map.has(s.scene_tag)?-1:i)});
  return map;
});
function jumps(row:unknown){
  return list(field(row,'commands')).flatMap((line,j)=>{
    if(typeof line!=='string') return [];
    const token=writableScene(line);
    return token?[{line,token,j}]:[];
  });
}
const nodes=computed(()=>scenes.value.map((s,i)=>{
  const id='s:'+String(s?.scene_tag)+':'+i;
  const buttons=list(s?.buttons).map(b=>({name:sceneText(field(b,'name')),jumps:jumps(b)}));
  const lifecycle=['on_open_commands','on_close_commands'].flatMap((key,n)=>{
    const links=jumps({commands:s?.[key]});
    return links.length?[{name:n?'↘':'↗',jumps:links}]:[];
  });
  const rows=[...buttons,...lifecycle];
  const ports:GraphPort[]=[{id:'in',side:'in',y:22,label:String(s?.scene_tag??i)}];
  rows.forEach((row,b)=>{
    const button=b<buttons.length;
    ports.push({id:String(b),side:'out',y:76+b*32,disabled:!button,
      icon:button?'link':undefined,label:button?l.value.wire:row.name,attrs:button?{'data-wire':b}:undefined});
  });
  return {id,i,title:String(s?.scene_tag??i),text:sceneText(s?.text),buttons,rows,ports,
    attrs:{'data-scene':i},w:220,h:68+32*rows.length};
}));
const byId=computed(()=>new Map(nodes.value.map(n=>[n.id,n])));
const edges=computed(()=>nodes.value.flatMap(n=>n.rows.flatMap((p,b)=>p.jumps.flatMap(({line,token,j})=>{
  const to=nodes.value[index.value.get(token.value)??-1];
  if(!to)return [];
  return [{id:JSON.stringify([n.id,b,j,to.id]),from:n.id,out:String(b),to:to.id,i:n.i,b,j,line,
    button:b<n.buttons.length,version:e.state?.version,attrs:{'data-dialogue-edge':token.action},
    active:n.i===e.selection&&(selected.value===b||selected.value===-1),dashed:token.action==='change',
    title:p.name+' → '+token.value+' / '+line}];
}))));
type Edge=typeof edges.value[number];
const activeEdge=ref('');
function pickEdge(edge?:Edge){
  if(edge)choose(edge.i,edge.button?edge.b:undefined);
  activeEdge.value=edge?.id??'';
}
// Choosing a different action in the inspector invalidates the previous cut target.
watch([()=>e.selection,selected,()=>e.state?.version],()=>{activeEdge.value=''}, {flush:'sync'});
function choose(i:number,b?:number){
  const node=nodes.value[i];
  if(node)workspace.selectedIds=[node.id];
  emit('choose',i,b);
}
function select(ids:string[]){
  workspace.selectedIds=ids;
  const n=byId.value.get(ids.at(-1)!);
  if(n)emit('choose',n.i);
}
function validate({from,out,to}:Connection){
  const source=byId.value.get(from),dest=byId.value.get(to);
  if(e.locked||!source||!dest)return false;
  const id=scenes.value[dest.i]?.scene_tag,row=field(scenes.value[source.i],'buttons',Number(out));
  if(typeof id!=='string'||index.value.get(id)!==dest.i||!/^[\w.:-]+$/.test(id))return l.value.noMatch;
  if(!obj(row)||row.commands!==undefined&&!Array.isArray(row.commands)||source.buttons[Number(out)]?.jumps.length>1)return l.value.ambiguous;
  return true;
}
function connect(request:Connection){
  const version=e.state?.version;
  if(version===undefined||validate(request)!==true)return;
  const source=byId.value.get(request.from)!,k=Number(request.out),i=source.i;
  const row=field(scenes.value[i],'buttons',k),id=byId.value.get(request.to)!.title;
  if(!obj(row)||row.commands!==undefined&&!Array.isArray(row.commands))return;
  const links=source.buttons[k].jumps,path=['minecraft:npc_dialogue','scenes',i,'buttons',k,'commands'];
  if(links.length===1){
    const {line,j,token}=links[0];
    e.sceneTarget([...path,j],line,token,id,version);
  }else if(!links.length){
    const line='dialogue open @s @initiator '+id;
    if(row.commands===undefined)e.edit(path,[line],version);
    else e.edit([...path,row.commands.length],line,version);
  }
  choose(i,k);
}
// Only remove the single, plain jump this editor knows how to create.
// Guarded commands, lifecycle hooks and compound branches stay in the composer.
function canDisconnect(edge:Edge){
  const row=field(scenes.value[edge.i],'buttons',edge.b);
  return edge.button&&!e.locked&&edge.version===e.state?.version&&field(row,'commands',edge.j)===edge.line&&
    /^\/?dialogue open @s @initiator [\w.:-]+$/.test(edge.line)&&nodes.value[edge.i]?.buttons[edge.b]?.jumps.length===1;
}
function disconnect(edge:Edge){
  if(canDisconnect(edge))e.edit(['minecraft:npc_dialogue','scenes',edge.i,'buttons',edge.b,'commands',edge.j],undefined,edge.version);
}
watch(()=>nodes.value[e.selection]?.id,id=>{
  if(id&&!workspace.selectedIds.includes(id))workspace.selectedIds=[id];
},{immediate:true});
watch(()=>scenes.value.length,()=>graph.value?.frame(),{flush:'post'});
defineExpose({focus:(i:number)=>{if(nodes.value[i])graph.value?.frame([nodes.value[i].id])}});
</script>
<template>
  <NodeGraph ref="graph" data-dialogue-graph :label="l.branch" :nodes="nodes" :edges="edges" :selected="workspace.selectedIds"
    :state="workspace.graph" :revision="e.state?.version" :locked="e.locked" :validate="validate"
    :can-disconnect="canDisconnect" :disconnect-label="t('graph.sceneCut')" @disconnect="disconnect"
    @select="select" @change="Object.assign(workspace.graph,$event)"
    @begin="(id,port)=>choose(byId.get(id)!.i,Number(port))" @connect="connect"
    :selected-edge="activeEdge" @edge="pickEdge">
    <template #node="{node:n,hot}">
      <button type="button" class="head" data-graph-handle :title="n.text"><b>{{ n.title }}</b><span>{{ n.text }}</span></button>
      <div v-for="(row,b) in n.rows" :key="b" class="port" @pointerdown.stop
        :class="{current:hot?hot.from===n.id&&hot.b===b:n.i===e.selection&&b===selected}">
        <button type="button" @click.stop="choose(n.i,b<n.buttons.length?b:undefined)" :title="row.name">{{ row.name }}</button>
        <small v-if="row.jumps.length" :title="row.jumps.map(j=>j.token.value).join(', ')">{{ row.jumps[0].token.action==='open'?'→':'↻' }} {{ row.jumps[0].token.value }}</small>
      </div>
    </template>
  </NodeGraph>
</template>

<style scoped>
button{display:block;min-width:0;flex:1;background:transparent;color:inherit;border:0;cursor:pointer;text-align:left;padding:0 14px}
button,small,.head>*{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.head{width:100%;height:60px;cursor:grab}
.head>*{display:block}
.head span{color:var(--l-text-2);margin-top:4px}
.port{display:flex;align-items:center;height:32px;box-sizing:border-box;border-top:1px solid var(--l-line);padding-right:15px}
.port small{color:var(--l-text-2);max-width:45%}
.current,.port:hover{background:var(--l-accent-soft)}
</style>
