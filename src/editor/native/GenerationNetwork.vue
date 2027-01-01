<script setup lang="ts">
import {computed,watch,toRefs} from 'vue';
import {LButton,LSelect} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import type {AssemblyRelation,AssemblyRow} from '../../../electron/platforms/bedrock/native/assembly';
import type {NativeKind} from '../../../electron/platforms/bedrock/native/registry';
import ResourceGraph, {type ResourceNode as GraphNode} from './ResourceGraph.vue';
import type {GraphEdge} from '../nodes/types';
import {labels} from '../world/labels';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor}>();
const emit=defineEmits<{open:[path:string]}>();
const e=props.editor,l=computed(labels);

const {depthCap,issuesOnly}=toRefs(e.generation!);

const short=(id:string)=>id.split(/[:/]/).at(-1)??id;
const kindFor=(relation:AssemblyRelation):NativeKind=>
  relation==='structure'?'jigsaw':relation==='element'?'structure':relation==='processor'?'processorList':'templatePool';
const isIssue=(status:AssemblyRow['status'])=>status!=='local'&&status!=='empty';

const depthOptions=computed(()=>[
  {value:'0',label:l.value.linkedAllDepth},
  {value:'2',label:'≤ 2'},
  {value:'3',label:'≤ 3'},
  {value:'5',label:'≤ 5'},
]);

const rows=computed(()=>e.report?.assembly?.rows??[]);
const issueCount=computed(()=>rows.value.filter(r=>isIssue(r.status)).length);

const graph=computed(()=>{
  const cap=Number(depthCap.value)||Infinity;
  const filtered=rows.value.filter(r=>r.depth<cap&&(!issuesOnly.value||isIssue(r.status)));
  const nodes=new Map<string,GraphNode>();
  const ensure=(id:string,init:Omit<GraphNode,'id'|'w'|'h'>)=>{
    const existing=nodes.get(id);
    if(existing){
      if(init.depth<existing.depth)existing.depth=init.depth;
      if(init.issue)existing.issue=true;
      return existing;
    }
    const w=init.kind==='empty'?126:212,h=init.kind==='empty'?40:58;
    const node:GraphNode={id,w,h,...init};
    nodes.set(id,node);
    return node;
  };
  const rootKey=e.path;
  ensure(rootKey,{kind:e.kind!,label:e.namesByPath.get(e.path)??short(e.id),sub:e.id,path:e.path,depth:0,root:true});

  const kinds=new Map(e.catalog.objects.map(o=>[o.path,o.kind]));
  const edges:GraphEdge[]=[];
  const seenEdge=new Set<string>();
  for(const r of filtered){
    const srcKind=(kinds.get(r.source) as NativeKind|undefined)??e.kind!;
    ensure(r.source,{kind:srcKind,label:e.namesByPath.get(r.source)??short(r.from),sub:r.from,path:r.source,depth:r.depth});
    const empty=r.status==='empty';
    const targetKey=r.path??(empty?'empty:'+r.source+':'+r.relation:'missing:'+r.relation+':'+r.id);
    const targetKind:GraphNode['kind']=empty?'empty':r.path?kindFor(r.relation):'missing';
    ensure(targetKey,{
      kind:targetKind,
      label:empty?'∅ '+t('native.link.empty'):(r.path && e.namesByPath.get(r.path))||short(r.id),
      sub:empty?r.id:r.path?r.id:t(`native.link.${r.status}`),
      path:r.path,
      depth:r.depth+1,
      issue:isIssue(r.status),
    });
    const edgeKey=[r.source,targetKey,r.relation,r.alias??'',r.name??'',r.repeated?'R':''].join('|');
    if(seenEdge.has(edgeKey))continue;
    seenEdge.add(edgeKey);
    const parts:string[]=[];
    if(r.repeated)parts.push('↻');
    if(r.weight!==undefined)parts.push('×'+r.weight);
    if(r.alias)parts.push(short(r.alias));
    if(r.name)parts.push(short(r.name));
    if(isIssue(r.status))parts.push(t(`native.link.${r.status}`));
    const title=[
      t(`native.link.${r.relation}`),
      r.weight!==undefined?t('native.link.weight',{weight:r.weight}):'',
      r.alias?t('native.link.alias',{alias:r.alias}):'',
      r.name?t('native.link.name')+' '+r.name:'',
      r.repeated?l.value.linkedCycle:'',
      isIssue(r.status)?t(`native.link.${r.status}`):'',
    ].filter(Boolean).join(', ');
    edges.push({id:edgeKey,from:r.source,to:targetKey,tag:parts.join(' '),title,
      tone:isIssue(r.status)?'warning':empty?'muted':r.repeated?'accent':undefined,
      dashed:!!r.repeated||empty||isIssue(r.status),attrs:{'data-network-edge':r.relation}});
  }

  return {nodes:[...nodes.values()],edges};
});
watch(issueCount,n=>{if(!n&&e.report?.assembly&&!e.pending)issuesOnly.value=false;});
</script>
<template>
  <ResourceGraph data-generation-network :editor="e" v-bind="graph" @open="emit('open',$event)">
    <template #tools>
      <LSelect data-network-depth v-model="depthCap" :options="depthOptions" :label="l.linkedDepthCap"/>
      <LButton v-if="issueCount" icon="alert" variant="subtle" :aria-pressed="issuesOnly" :title="l.linkedIssuesOnly" @click="issuesOnly=!issuesOnly">
        {{ issueCount }}
      </LButton>
    </template>
    <template #overlay>
      <small v-if="e.report?.assembly?.truncated" class="truncated">{{ t('native.networkStopped') }}</small>
    </template>
  </ResourceGraph>
</template>
<style scoped>
[data-network-depth]{width:105px;flex:none}
@container graph (width < 490px){[data-network-depth]{width:78px}}
.truncated{position:absolute;top:10px;left:10px;padding:4px 8px;border-radius:5px;background:color-mix(in srgb,var(--canvas) 92%,transparent);border:1px solid var(--l-accent-amber);color:var(--l-accent-amber);font-size:11px}
</style>
