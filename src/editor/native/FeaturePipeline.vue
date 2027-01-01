<script setup lang="ts">
import {computed} from 'vue';
import {LIcon} from 'lattice-ui';
import {plugin} from '../../../electron/platforms/bedrock/bedrock';
import {t} from '../../../electron/i18n';
import {featureLabels,type SettingKey} from '../../../electron/platforms/bedrock/native/featureFields';
import {isFeature} from '../../../electron/platforms/bedrock/native/registry';
import {oreInfo} from '../../../electron/platforms/bedrock/native/ore';
import {icons} from '../libraryTree';
import ItemImage from '../loot/ItemImage.vue';
import ResourceGraph, {type ResourceNode as PipeNode} from './ResourceGraph.vue';
import type {GraphEdge} from '../nodes/types';
import {labels} from '../world/labels';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor}>();
const emit=defineEmits<{open:[path:string]}>();
const e=props.editor,l=computed(labels);

interface PipeEdge extends GraphEdge { cycle?:boolean }

const short=(id:string)=>id.split(/[:/]/).at(-1)??id;

const featureName=computed(()=>e.data?.root?.slice(10)??'');
const currentTitle=computed(()=>e.kind==='feature'&&isFeature(featureName.value)?t(`features.${featureName.value}`):plugin(e.kind!).label);
const titles={count:'native.count',discard_chance_on_air_exposure:'native.exposure',controls:'native.controlCount',base_size:'native.baseSize'} as const;
const statLabel=(key:string)=>Object.hasOwn(titles,key)?t(titles[key as keyof typeof titles]):
  e.kind==='feature'&&Object.hasOwn(featureLabels,key)?t(featureLabels[key as SettingKey]):key;
const stats=computed(()=>e.data?.summary.values.filter(v=>!['replace_rules'].includes(v.key)&&
  (e.kind!=='featureRule'||!['places_feature','placement_pass'].includes(v.key))&&
  (featureName.value!=='ore_feature'||v.key!=='discard_chance_on_air_exposure')&&
  (!e.scatter||!['iterations','coordinate_eval_order','scatter_chance'].includes(v.key))).slice(0,5)??[]);

const oreBlocks=computed(()=>{
  if(featureName.value!=='ore_feature')return [];
  const info=oreInfo(e.data?.data);
  return info?.rows.slice(0,6).map(r=>({place:r.place,target:r.unrestricted?'*':r.replace[0]??''}))??[];
});

const scatterPlane=computed(()=>{
  const s=e.scatter;
  if(!s?.clean)return;
  const x=s.axes[0].extent,z=s.axes[2].extent;
  if(![...x,...z].every(n=>Number.isFinite(n)&&Math.abs(Number(n))<1e9))return;
  const [x0,x1]=x as number[],[z0,z1]=z as number[];
  const lowX=Math.min(0,x0),lowZ=Math.min(0,z0);
  const w=Math.max(0,x1)-lowX,h=Math.max(0,z1)-lowZ;
  const scale=96/Math.max(w,h,1);
  const ox=68-scale*(lowX+w/2),oz=68-scale*(lowZ+h/2);
  return {ox,oz,x:ox+x0*scale,z:oz+z0*scale,w:(x1-x0)*scale,h:(z1-z0)*scale,
    xText:x0===x1?String(x0):`${x0}…${x1}`,zText:z0===z1?String(z0):`${z0}…${z1}`};
});

const graph=computed(()=>{
  const objs=e.catalog.objects.filter(o=>o.kind==='feature'||o.kind==='featureRule');
  const byPath=new Map(objs.map(o=>[o.path,o]));
  const byId=new Map<string,typeof objs>();
  for(const o of objs){
    for(const id of new Set([o.id,...(o.nativeIds??[])].filter((v):v is string=>!!v))){
      const list=byId.get(id)??[];
      list.push(o);
      byId.set(id,list);
    }
  }
  const linksByPath=new Map<string,string[]>(),parents=new Map<string,Set<string>>();
  for(const path of new Set([...byPath.keys(),e.path])){
    const links=path===e.path&&e.data?.links?e.data.links:byPath.get(path)?.nativeLinks??[];
    const targets=links.filter(link=>link.type==='feature').map(link=>link.id);
    linksByPath.set(path,targets);
    for(const id of targets){
      if(!parents.has(id))parents.set(id,new Set());
      parents.get(id)!.add(path);
    }
  }
  const childLinks=(path:string)=>linksByPath.get(path)??[];

  // Trace upstream parents pointing to the active feature (up to depth 6).
  const upstream=new Set<string>([e.path]);
  const roots=new Set<string>();
  const upQueue=[{path:e.path,d:0}];
  while(upQueue.length){
    const cur=upQueue.shift()!;
    const entry=byPath.get(cur.path);
    const ids=new Set([cur.path===e.path?e.id:entry?.id,...(entry?.nativeIds??[])].filter((v):v is string=>!!v));
    let foundParent=false;
    if(cur.d<6&&ids.size){
      for(const id of ids)for(const path of parents.get(id)??[]){
        if(path===cur.path)continue;
        foundParent=true;
        if(!upstream.has(path)){
          upstream.add(path);
          upQueue.push({path,d:cur.d+1});
        }
      }
    }
    if(!foundParent)roots.add(cur.path);
  }
  if(!roots.size)roots.add(e.path);

  const nodes=new Map<string,PipeNode>();
  const inCount=new Map<string,number>();
  const ensure=(id:string,init:Omit<PipeNode,'id'|'w'|'h'>)=>{
    const cur=nodes.get(id);
    if(cur){
      if(init.depth<cur.depth)cur.depth=init.depth;
      if(init.cycle)cur.cycle=true;
      return cur;
    }
    const w=init.kind==='vanilla'||init.kind==='missing'?184:214;
    const h=init.kind==='vanilla'||init.kind==='missing'?46:60;
    const node:PipeNode={id,w,h,...init};
    nodes.set(id,node);
    return node;
  };
  const labelFor=(path:string)=>{
    const o=byPath.get(path);
    const k=(path===e.path?e.kind:o?.kind)==='featureRule'?'featureRule':'feature';
    const rawRoot=path===e.path?e.data?.root:o?.nativeRoot;
    const feat=rawRoot?.slice(10)??'';
    const id=path===e.path?e.id:o?.id??path;
    const badge=k==='featureRule'?plugin('featureRule').label:isFeature(feat)?t(`features.${feat}`):plugin('feature').label;
    return {kind:k as 'feature'|'featureRule',id,label:e.namesByPath.get(path)??short(id),badge};
  };

  const edges:PipeEdge[]=[];
  const seenEdge=new Set<string>();
  const expanded=new Set<string>();

  function walk(path:string,depth:number,stack:Set<string>){
    const meta=labelFor(path);
    ensure(path,{kind:meta.kind,label:meta.label,sub:meta.id,badge:meta.badge,path,depth,root:path===e.path});
    if(depth>=8)return;
    const children=childLinks(path);
    for(const targetId of children){
      const matches=byId.get(targetId)??[];
      const target=matches.length===1?matches[0]:undefined;
      const targetKey=target?target.path:(targetId.startsWith('minecraft:')?'vanilla:'+targetId:'missing:'+targetId);
      const isCycle=!!target&&stack.has(target.path);
      if(target){
        const tMeta=labelFor(target.path);
        ensure(targetKey,{kind:tMeta.kind,label:tMeta.label,sub:tMeta.id,badge:tMeta.badge,path:target.path,depth:depth+1,root:target.path===e.path,cycle:isCycle});
      }else{
        const vanilla=targetId.startsWith('minecraft:');
        ensure(targetKey,{kind:vanilla?'vanilla':'missing',label:short(targetId),sub:targetId,
          badge:vanilla?l.value.featureVanilla:t('native.link.unresolved'),depth:depth+1});
      }
      const ek=path+'->'+targetKey;
      if(!seenEdge.has(ek)){
        seenEdge.add(ek);
        inCount.set(targetKey,(inCount.get(targetKey)??0)+1);
        const missing=!target&&!targetId.startsWith('minecraft:');
        const vanilla=!target&&!missing;
        edges.push({id:ek,from:path,to:targetKey,cycle:isCycle,
          tone:isCycle||missing?'warning':vanilla?'muted':undefined,dashed:isCycle||!target,
          attrs:{'data-pipeline-edge':isCycle?'cycle':missing?'missing':'link'},tag:isCycle?'⚠ ↻':'',
          title:isCycle?l.value.featureCycle:missing?t('native.link.unresolved'):meta.id+' → '+targetId});
      }
      if(target&&!isCycle&&!expanded.has(target.path)){
        expanded.add(target.path);
        const nextStack=new Set(stack);
        nextStack.add(target.path);
        walk(target.path,depth+1,nextStack);
      }
    }
  }

  for(const r of roots){
    expanded.add(r);
    walk(r,0,new Set([r]));
  }
  // Compute project-wide incoming reference counts so shared features always display their reuse badge.
  const globalRefs=new Map<string,Set<string>>();
  for(const o of objs){
    for(const targetId of childLinks(o.path)){
      const matches=byId.get(targetId)??[];
      if(matches.length!==1)continue;
      const key=matches[0].path;
      const set=globalRefs.get(key)??new Set();
      set.add(o.path);
      globalRefs.set(key,set);
    }
  }
  for(const [id,node] of nodes){
    const count=Math.max(inCount.get(id)??0,globalRefs.get(id)?.size??0);
    if(count>1)node.shared=count;
  }

  return {nodes:[...nodes.values()],edges};
});
const cycleCount=computed(()=>graph.value.edges.filter(edge=>edge.cycle).length);
</script>
<template>
  <ResourceGraph data-feature-pipeline pipeline :editor="e" v-bind="graph" @open="emit('open',$event)">
    <template #overlay>
      <div class="hud-top">
        <div class="hud-card">
          <div class="hud-title">
            <LIcon :name="icons[e.kind!]"/>
            <strong>{{ currentTitle }}</strong>
            <LIcon v-if="cycleCount" name="alert" class="warn" :title="l.featureCycle"/>
          </div>
          <div v-if="stats.length" class="stats">
            <div v-for="(item,i) in stats" :key="i"><small>{{ statLabel(item.key) }}</small><b>{{ item.value }}</b></div>
          </div>
          <div v-if="oreBlocks.length" class="blocks">
            <span v-for="(b,i) in oreBlocks" :key="i" class="chip" :title="b.place">
              <ItemImage :id="b.place"/>
              <code>{{ short(b.place) }}</code>
            </span>
          </div>
        </div>
        <div v-if="scatterPlane" class="hud-plane" data-feature-plane>
          <svg viewBox="0 0 136 136" role="img" :aria-label="l.featurePipeline">
            <line x1="0" :y1="scatterPlane.oz" x2="136" :y2="scatterPlane.oz" stroke="var(--l-line)"/>
            <line :x1="scatterPlane.ox" y1="0" :x2="scatterPlane.ox" y2="136" stroke="var(--l-line)"/>
            <rect :x="scatterPlane.x" :y="scatterPlane.z" :width="Math.max(4,scatterPlane.w)" :height="Math.max(4,scatterPlane.h)"
              fill="var(--l-accent)" fill-opacity=".22" stroke="var(--l-accent)" stroke-width="1.5"/>
            <circle :cx="scatterPlane.ox" :cy="scatterPlane.oz" r="2.5" fill="var(--l-text)"/>
          </svg>
          <small>{{ l.axisX }} {{ scatterPlane.xText }}  {{ l.axisZ }} {{ scatterPlane.zText }}</small>
        </div>
      </div>
    </template>
  </ResourceGraph>
</template>
<style scoped>
.hud-top{position:absolute;top:10px;left:10px;right:10px;display:flex;align-items:flex-start;justify-content:space-between;gap:10px;pointer-events:none}
.hud-card,.hud-plane{border-radius:8px;background:color-mix(in srgb,var(--canvas) 92%,transparent);border:1px solid var(--l-line);box-shadow:0 3px 14px #0002;backdrop-filter:blur(12px)}
.hud-card{padding:8px 11px;display:grid;gap:6px;max-width:min(460px,68%);max-height:35cqh;overflow:auto;pointer-events:auto}
.hud-title{display:flex;align-items:center;gap:6px;font-size:12px}
.hud-title>.l-icon{color:var(--l-accent);flex:none}
.warn{color:var(--l-accent-amber);font-size:11px}
.stats{display:flex;flex-wrap:wrap;gap:6px 14px}
.stats>div{display:flex;align-items:baseline;gap:5px}
.stats small{color:var(--l-text-2);font-size:11px}
.stats b{font:600 12px var(--l-mono)}
.blocks{display:flex;flex-wrap:wrap;gap:5px}
.chip{display:inline-flex;align-items:center;gap:4px;padding:2px 6px;border-radius:5px;background:var(--strip);border:1px solid var(--l-line);font:11px var(--l-mono)}
.chip :deep(img){width:16px;height:16px}
.hud-plane{padding:6px;display:grid;justify-items:center;gap:3px}
.hud-plane svg{width:116px;height:116px;display:block}
.hud-plane small{font:10.5px var(--l-mono);color:var(--l-text-2)}
@container graph (width < 490px){.hud-plane svg{width:76px;height:76px}.hud-card{max-width:60%}.hud-plane small{font-size:9px}}
</style>
