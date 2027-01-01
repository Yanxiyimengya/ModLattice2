<script setup lang="ts">
import {stateKeys} from './labels';
import {computed} from 'vue';
import {LButton,LPropertyGroup,LPropertyRow,LSelect,LSwitch} from 'lattice-ui';
import type {Vec} from '../../../electron/platforms/bedrock/world/types';
import type {BlockState} from '../../../electron/platforms/bedrock/compatibility/blockStates';
import {plus,type SceneModel} from './model';
import {labels} from './labels';
import {stateLabel as label,stateOptions} from './blockState';
import {orientKey} from '../../../electron/platforms/bedrock/world/transform';
import {blockName} from '../../../electron/platforms/bedrock/compatibility/blockNames';
import {locale} from '../../../electron/i18n';
import type {Tiles} from './tiles';
import {useLoot} from '../loot/editor';
import BlockIcon from './BlockIcon.vue';
const props=defineProps<{model:SceneModel;revision:number;point:Vec;tiles?:Tiles;disabled?:boolean}>();
const emit=defineEmits<{state:[key:string,value:string|number|boolean];water:[value:boolean];rotate:[];remove:[]}>();
const l=computed(labels),inventory=useLoot();
const cell=computed(()=>{void props.revision;return props.model.inspect(props.point);});
const name=computed(()=>cell.value.b?.name);
const connector=computed(()=>props.model.structure?.connectors.some(c=>c.index===cell.value.i));
const actor=computed(()=>cell.value.record);
const display=computed(()=>{
  const n=props.model.rules&&name.value&&blockName(props.model.rules.target,name.value);
  return n?(locale()==='zh-CN'?n.zh:n.en):name.value&&inventory.resource(name.value)?.label||name.value;
});
const defs=computed(()=>actor.value?.id==='ShulkerBox'?[...cell.value.defs??[],{name:'@facing',values:[0,1,2,3,4,5]}]:cell.value.defs);
const unknown=computed(()=>Object.entries(cell.value.b?.states??{}).filter(([key])=>!defs.value?.some(d=>d.name===key)));
function change(s:BlockState,value:string){
  const next=s.values.find(v=>String(v)===value);
  if(next!==undefined)emit('state',s.name,next);
}
</script>
<template>
  <LPropertyGroup data-cell-inspector :label="l.selectedBlock">
    <div class="cell-info">
      <div v-if="name" class="cell-icon"><BlockIcon :name="name" :tiles="tiles"/></div>
      <div><strong v-if="name">{{ display }}</strong>
        <code>{{ name??l.voidCell }}</code>
        <code data-cell-coords>{{ plus(point,model.v.origin).map((v,i)=>'XYZ'[i]+' '+v).join('   ') }}</code>
      </div>
    </div>
    <LPropertyRow v-if="cell.water" :label="l.waterlogged" data-cell-water>
      <LSwitch :disabled="disabled" hide-label :label="l.waterlogged" :model-value="cell.wet" @update:model-value="emit('water',$event)"/>
    </LPropertyRow>
    <LPropertyRow v-else-if="cell.wet" :label="l.waterlogged" data-water-readonly>
      <span>{{ l.readOnly }}</span>
    </LPropertyRow>
    <div v-if="(defs?.some(s=>orientKey.test(s.name)))||(name&&!cell.locked&&name!=='minecraft:air')" class="cell-actions">
      <LButton v-if="defs?.some(s=>orientKey.test(s.name))" data-cell-rotate variant="subtle" icon="reset" :title="stateKeys.rotate" :disabled="disabled" @click="emit('rotate')">{{ l.rotate }}</LButton>
      <LButton v-if="name&&!cell.locked&&name!=='minecraft:air'" data-cell-remove icon="trash" variant="subtle" :title="stateKeys.remove" :disabled="disabled" @click="emit('remove')">{{ l.remove }}</LButton>
    </div>
    <template v-if="defs">
      <LPropertyRow v-for="[k,value] in unknown" :key="k" :label="k" :title="l.readOnly">
        <code>{{ value }}</code>
      </LPropertyRow>
      <LPropertyRow v-for="s of defs" :key="s.name" :label="label(s.name)" :title="s.name" :data-cell-state="s.name">
        <LSwitch v-if="typeof s.values[0]==='boolean'" hide-label :disabled="disabled" :label="label(s.name)"
          :model-value="!!cell.b.states[s.name]" @update:model-value="emit('state',s.name,$event)"/>
        <LSelect v-else :model-value="String(s.name==='@facing'?actor?.facing??1:cell.b.states[s.name])" :label="s.name" :disabled="disabled"
          :options="stateOptions(s,name)" @update:model-value="change(s,$event)"/>
      </LPropertyRow>
    </template>
    <template v-else-if="!connector&&cell.b&&Object.keys(cell.b.states).length">
      <LPropertyRow v-for="(value,k) in cell.b.states" :key="k" :label="String(k)">
        <code>{{ value }}</code>
      </LPropertyRow>
    </template>
    <LPropertyRow v-if="cell.extra" :label="cell.extra.name" data-cell-extra>
      <code v-if="cell.wet">{{ cell.extra.states.liquid_depth??'–' }}</code>
    </LPropertyRow>
  </LPropertyGroup>
</template>
<style scoped>
.cell-info{display:flex;gap:10px;align-items:center;padding:4px}
.cell-info>div{min-width:0}
.cell-icon{flex:none;width:42px}
.cell-icon :deep(img),.cell-icon :deep(.thumbnail){width:40px;height:40px;object-fit:contain}
.cell-info strong{font-weight:550;font-size:13px}
.cell-info code{display:block;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--l-text-2);font-size:11.5px;margin-top:3px}
.cell-info [data-cell-coords]{color:var(--l-accent)}
p.locked{color:var(--l-accent-amber)}
[data-cell-extra],[data-water-readonly]{color:var(--l-accent)}
.cell-actions{display:flex;gap:6px;align-items:center}
.cell-actions .l-button{flex:1}
.cell-info strong,p{overflow-wrap:anywhere}
</style>
