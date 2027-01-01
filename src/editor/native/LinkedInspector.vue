<script setup lang="ts">
import { read, finite, text } from '../../../electron/serialization/values';
import {computed} from 'vue';
import {LButton,LIcon,LInput,LNumber,LSelect} from 'lattice-ui';
import {plugin} from '../../../electron/platforms/bedrock/bedrock';
import {display,t} from '../../../electron/i18n';
import {obj} from '../../../electron/platforms/bedrock/native/check';
import {structurePosition} from '../../../electron/platforms/bedrock/native/structureView';
import {icons} from '../libraryTree';
import {labels} from '../world/labels';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor}>();
const emit=defineEmits<{open:[path:string]}>();
const e=props.editor,l=computed(labels);
const target=computed(()=>e.linked);
const body=computed(()=>target.value?.body);
const root=computed(()=>target.value?.root);
const short=(id:string)=>id.split(/[:/]/).at(-1)??id;

const poolElements=computed(()=>{
  if(target.value?.kind!=='templatePool'||!Array.isArray(body.value?.elements))return [];
  return body.value.elements as {weight?:number;element?:{element_type?:string;location?:string;processors?:string}}[];
});
const poolSum=computed(()=>poolElements.value.reduce((n,r)=>n+(Number.isFinite(r?.weight)?Math.max(0,r.weight!):0),0));

const setStructures=computed(()=>{
  if(target.value?.kind!=='structureSet'||!Array.isArray(body.value?.structures))return [];
  return body.value.structures as {structure?:string;weight?:number}[];
});
const setSum=computed(()=>setStructures.value.reduce((n,r)=>n+(Number.isFinite(r?.weight)?Math.max(0,r.weight!):0),0));

const procRules=computed(()=>{
  if(target.value?.kind!=='processorList'||!Array.isArray(body.value?.processors))return [];
  const out:{pi:number;ri:number;input:string;output:string;prob?:number}[]=[];
  body.value.processors.forEach((p:unknown,pi:number)=>{
    if(obj(p)&&p.processor_type==='minecraft:rule'&&Array.isArray(p.rules)){
      p.rules.forEach((r:unknown,ri:number)=>{
        out.push({
          pi,ri,
          input:text(read(r,'input_predicate','block'))??text(read(r,'input_predicate','predicate_type'))??'?',
          output:text(read(r,'output_state','name'))??'?',
          prob:finite(read(r,'input_predicate','probability')),
        });
      });
    }
  });
  return out;
});

const connectors=computed(()=>{
  if(target.value?.kind!=='structure'||!Array.isArray(body.value?.connectors))return [];
  return body.value.connectors as {index:number;name?:string;target?:string;target_pool?:string;final_state?:string}[];
});

const adaptations=['none','bury','beard_thin','beard_box','encapsulate'].map(value=>({value,label:value}));

function edit(field:(string|number)[],value:unknown){
  if(!root.value||target.value?.locked)return;
  void e.editLinked([root.value,...field],value);
}
function openPort(index:number){
  if(!target.value)return;
  e.portRequest={path:target.value.path,index};
  emit('open',target.value.path);
}
</script>
<template>
  <section v-if="target" class="linked-card" data-linked-inspector :data-linked-kind="target.kind">
    <header>
      <LIcon :name="icons[target.kind]"/>
      <div class="title">
        <strong>
          {{ e.namesByPath.get(target.path) || plugin(target.kind).label }}
          <i v-if="target.dirty" class="dirty-dot" :title="l.dirty"/>
        </strong>
        <code :title="target.path">{{ target.id }}</code>
      </div>
      <div class="tools">
        <LButton v-if="target.canUndo" icon="reset" icon-only variant="subtle" :disabled="target.locked"
          :title="l.undo" :label="l.undo" data-linked-undo @click="e.undoLinked('undo')"/>
        <LButton v-if="target.canRedo" icon="chevronRight" icon-only variant="subtle" :disabled="target.locked"
          :title="l.redo" :label="l.redo" data-linked-redo @click="e.undoLinked('redo')"/>
        <LButton icon="arrowUpRight" icon-only variant="subtle" :title="l.linkedOpen" :label="l.linkedOpen"
          data-linked-open @click="emit('open',target.path)"/>
        <LButton icon="close" icon-only variant="subtle" :title="l.linkedBack" :label="l.linkedBack"
          data-linked-close @click="e.inspectLinked()"/>
      </div>
    </header>
    <p v-if="target.external" class="warn" role="alert">{{ l.linkedConflict }}</p>
    <p v-else-if="target.error" class="warn" role="alert">{{ display(target.error) }}</p>
    <p v-else-if="target.loading" class="muted">{{ l.loading }}…</p>

    <template v-else-if="body">
      <template v-if="target.kind==='templatePool'">
        <div class="row">
          <span>{{ t('native.link.fallback') }}</span>
          <LInput data-linked-fallback :label="t('native.link.fallback')" :model-value="String(body.fallback??'')"
            :disabled="target.locked" @change="edit(['fallback'],($event.target as HTMLInputElement).value.trim())"/>
        </div>
        <div v-for="(row,i) in poolElements.slice(0,24)" :key="i" class="item-row" :data-linked-element="i">
          <div class="item-meta">
            <code :title="row?.element?.location??row?.element?.element_type">
              {{ row?.element?.element_type==='minecraft:empty_pool_element'?'∅ '+t('native.link.empty'):short(row?.element?.location??'?') }}
            </code>
            <small v-if="poolSum&&Number.isFinite(row?.weight)">{{ (100*(row.weight!)/poolSum).toFixed(1) }}%</small>
          </div>
          <LNumber :data-linked-weight="i" :label="t('native.weight')" :model-value="Number(row?.weight??1)"
            :min="1" :max="200" :step="1" :precision="0" :disabled="target.locked"
            @update:model-value="edit(['elements',i,'weight'],$event)"/>
        </div>
      </template>

      <template v-else-if="target.kind==='jigsaw'">
        <div class="row">
          <span>{{ t('native.link.start') }}</span>
          <LInput :label="t('native.link.start')" :model-value="String(body.start_pool??'')" :disabled="target.locked"
            @change="edit(['start_pool'],($event.target as HTMLInputElement).value.trim())"/>
        </div>
        <div v-if="Number.isInteger(body.max_depth)" class="row">
          <span>{{ l.maxDepth }}</span>
          <LNumber data-linked-depth :label="l.maxDepth" :model-value="body.max_depth" :min="0" :max="20" :step="1" :precision="0"
            :disabled="target.locked" @update:model-value="edit(['max_depth'],$event)"/>
        </div>
        <div class="row">
          <span>{{ l.startJigsaw }}</span>
          <LInput :label="l.startJigsaw" :model-value="String(body.start_jigsaw_name??'')" :disabled="target.locked"
            :placeholder="t('native.link.empty')" @change="edit(['start_jigsaw_name'],($event.target as HTMLInputElement).value.trim()||undefined)"/>
        </div>
        <div v-if="Number.isInteger(body.max_distance_from_center)" class="row">
          <span>{{ l.maxDistance }}</span>
          <LNumber :label="l.maxDistance" :model-value="body.max_distance_from_center" :min="1" :max="128" :step="1" :precision="0"
            :disabled="target.locked" @update:model-value="edit(['max_distance_from_center'],$event)"/>
        </div>
        <div v-else-if="obj(body.max_distance_from_center)&&Number.isInteger(body.max_distance_from_center.horizontal)" class="row">
          <span>{{ l.maxDistanceH }}</span>
          <LNumber :label="l.maxDistanceH" :model-value="body.max_distance_from_center.horizontal" :min="1" :max="128" :step="1" :precision="0"
            :disabled="target.locked" @update:model-value="edit(['max_distance_from_center','horizontal'],$event)"/>
        </div>
        <div v-if="body.terrain_adaptation!==undefined" class="row">
          <span>{{ l.terrainAdapt }}</span>
          <LSelect :label="l.terrainAdapt" :model-value="String(body.terrain_adaptation)" :options="adaptations"
            :disabled="target.locked" @update:model-value="edit(['terrain_adaptation'],$event)"/>
        </div>
      </template>

      <template v-else-if="target.kind==='structureSet'">
        <div v-if="Number.isInteger(body.placement?.spacing)" class="row">
          <span>{{ t('native.spread') }}</span>
          <LNumber :label="t('native.spread')" :model-value="body.placement.spacing" :min="(body.placement.separation??0)+1" :max="65535"
            :step="1" :precision="0" :disabled="target.locked" @update:model-value="edit(['placement','spacing'],$event)"/>
        </div>
        <div v-if="Number.isInteger(body.placement?.separation)" class="row">
          <span>{{ t('native.minimum') }}</span>
          <LNumber :label="t('native.minimum')" :model-value="body.placement.separation" :min="0" :max="Math.max(0,(body.placement.spacing??1)-1)"
            :step="1" :precision="0" :disabled="target.locked" @update:model-value="edit(['placement','separation'],$event)"/>
        </div>
        <div v-for="(row,i) in setStructures.slice(0,24)" :key="i" class="item-row">
          <div class="item-meta">
            <code :title="row?.structure">{{ short(row?.structure??'?') }}</code>
            <small v-if="setSum&&Number.isFinite(row?.weight)">{{ (100*(row.weight!)/setSum).toFixed(1) }}%</small>
          </div>
          <LNumber :label="t('native.weight')" :model-value="Number(row?.weight??1)" :min="1" :max="200" :step="1" :precision="0"
            :disabled="target.locked" @update:model-value="edit(['structures',i,'weight'],$event)"/>
        </div>
      </template>

      <template v-else-if="target.kind==='processorList'">
        <div v-for="(rule,i) in procRules.slice(0,16)" :key="i" class="item-row">
          <div class="item-meta">
            <code :title="rule.input+' → '+rule.output">{{ short(rule.input) }} → {{ short(rule.output) }}</code>
          </div>
          <LNumber v-if="rule.prob!==undefined" :label="l.probability" :model-value="rule.prob"
            :min="0" :max="1" :step="0.05" :precision="3" :disabled="target.locked"
            @update:model-value="edit(['processors',rule.pi,'rules',rule.ri,'input_predicate','probability'],$event)"/>
        </div>
      </template>

      <template v-else-if="target.kind==='structure'">
        <div v-if="Array.isArray(body.size)" class="row">
          <span>{{ l.dimensions }}</span>
          <code>{{ body.size.join(' × ') }}</code>
        </div>
        <div v-for="(c,i) in connectors.slice(0,16)" :key="i" class="port-row">
          <div class="item-meta">
            <code>{{ c.name||'Jigsaw' }} → {{ c.target||'?' }}</code>
            <small :title="c.target_pool">{{ short(c.target_pool||'minecraft:empty') }} ({{ Array.isArray(body.size)?structurePosition(body.size,c.index).join(', '):c.index }})</small>
          </div>
          <LButton icon="vector3" icon-only variant="subtle" :title="l.editPort" :label="l.editPort" @click="openPort(c.index)"/>
        </div>
      </template>

      <template v-else-if="target.kind==='featureRule'">
        <div v-if="body.description?.places_feature!==undefined" class="row">
          <span>{{ t('native.ruleBinding') }}</span>
          <LInput data-linked-places :label="t('native.ruleBinding')" :model-value="String(body.description.places_feature??'')"
            :disabled="target.locked" @change="edit(['description','places_feature'],($event.target as HTMLInputElement).value.trim())"/>
        </div>
        <div v-if="body.conditions?.placement_pass!==undefined" class="row">
          <span>{{ t('native.ruleWhen') }}</span>
          <LInput :label="t('native.ruleWhen')" :model-value="String(body.conditions.placement_pass??'')"
            :disabled="target.locked" @change="edit(['conditions','placement_pass'],($event.target as HTMLInputElement).value.trim())"/>
        </div>
        <div v-if="Number.isInteger(body.distribution?.iterations)" class="row">
          <span>{{ t('native.scatterIterations') }}</span>
          <LNumber data-linked-iterations :label="t('native.scatterIterations')" :model-value="body.distribution.iterations"
            :min="0" :max="4096" :step="1" :precision="0" :disabled="target.locked"
            @update:model-value="edit(['distribution','iterations'],$event)"/>
        </div>
      </template>

      <template v-else-if="target.kind==='feature'">
        <div v-if="Number.isInteger(body.count)" class="row">
          <span>{{ t('native.count') }}</span>
          <LNumber data-linked-count :label="t('native.count')" :model-value="body.count" :min="1" :max="2147483647"
            :step="1" :precision="0" :disabled="target.locked" @update:model-value="edit(['count'],$event)"/>
        </div>
        <div v-if="Number.isInteger(body.iterations)" class="row">
          <span>{{ t('native.scatterIterations') }}</span>
          <LNumber data-linked-iterations :label="t('native.scatterIterations')" :model-value="body.iterations" :min="0" :max="4096"
            :step="1" :precision="0" :disabled="target.locked" @update:model-value="edit(['iterations'],$event)"/>
        </div>
        <div v-if="typeof body.places_feature==='string'" class="row">
          <span>{{ t('native.ruleBinding') }}</span>
          <LInput :label="t('native.ruleBinding')" :model-value="body.places_feature" :disabled="target.locked"
            @change="edit(['places_feature'],($event.target as HTMLInputElement).value.trim())"/>
        </div>
      </template>
    </template>
  </section>
</template>
<style scoped>
.linked-card{display:grid;gap:7px;padding:8px;margin-bottom:8px;border:1px solid color-mix(in srgb,var(--l-accent) 42%,var(--l-line));border-radius:7px;background:color-mix(in srgb,var(--l-accent) 6%,var(--l-surface))}
header{display:flex;align-items:center;gap:6px;min-width:0}
header>.l-icon{color:var(--l-accent);flex:none}
.title{display:grid;min-width:0;flex:1;gap:1px}
.title strong{display:flex;align-items:center;gap:5px;font-size:12px;font-weight:600}
.title code{font:11px/1.4 var(--l-mono);color:var(--l-text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dirty-dot{width:6px;height:6px;border-radius:50%;background:var(--l-accent);flex:none}
.tools{display:flex;align-items:center;gap:2px;flex:none}
.row,.item-row,.port-row{display:grid;align-items:center;gap:6px;font-size:12px}
.row{grid-template-columns:var(--l-property-label-width,84px) minmax(0,1fr)}
.item-row{grid-template-columns:minmax(0,1fr) minmax(126px,44%)}
.linked-card :deep(.l-number){min-width:0;max-width:none;width:100%}
.linked-card :deep(.l-number button){width:21px}
.port-row{grid-template-columns:minmax(0,1fr) auto}
.row>span,.muted,small{color:var(--l-text-2);font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.item-meta{display:grid;min-width:0;gap:1px}
.item-meta code{font:11.5px/1.4 var(--l-mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.warn{color:var(--l-accent-amber);font-size:11.5px;margin:0}
p{margin:0}
</style>
