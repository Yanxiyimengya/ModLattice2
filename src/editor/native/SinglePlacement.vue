<script setup lang="ts">
import { read } from '../../../electron/serialization/values';
import {LButton,LDialog,LInput,LSelect,LSwitch} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {attach} from '../../../electron/platforms/bedrock/native/placementRules';
import BlockChoice from './BlockChoice.vue';
import ItemImage from '../loot/ItemImage.vue';
import {usePlacement} from './placement';
import type {NativeEditor} from './editor';

const props=defineProps<{editor:NativeEditor}>();
const e=props.editor;
const {info,picker,show,issue,action,face,name,key,value,enabled,clear,raise,list,current,keys,values,isState,isRule,isList,
  advanced,existing,actions,ruleOptions,faces,preview,open,select,apply}=usePlacement(e);
const ratio=(n:number)=>n>0 && n<0.0001?'<0.01%':(Math.round(n*10000)/100)+'%';
const summary=(v:unknown)=>Array.isArray(v)?v.map(summaryValue).join(', '):summaryValue(v);
const summaryValue=(v:unknown)=>read(v,'name')?JSON.stringify(v):String(v);
</script>

<template>
  <section v-if="info" class="placement" data-single-placement>
    <header>
      <h3>{{ t('native.placementBlocks') }}</h3>
      <LButton v-if="info.supported" data-placement-add icon="plus" :disabled="e.locked" @click="open('add')">{{ actions.add }}</LButton>
    </header>
    <div v-for="item of info.items" :key="item.index" class="choice" :data-placement-index="item.index">
      <div class="placed">
        <ItemImage v-if="item.id" :id="item.id"/>
        <div>
          <code>{{ item.id || '—' }}</code>
          <small v-for="(v,k) of item.selected" :key="k">{{ k }} = {{ JSON.stringify(v) }}</small>
        </div>
        <b v-if="info.weighted && item.share!==null">{{ ratio(item.share) }}</b>
      </div>
      <div v-if="info.weighted && item.share!==null" class="share"><i :style="{width:(item.share*100)+'%'}"/></div>
      <div class="actions">
        <LButton variant="subtle" data-placement-name :disabled="e.locked || !item.nameEditable" :title="item.nameEditable?actions.set:t('native.placementOpaque')" @click="open('set',item.index)">{{ actions.set }}</LButton>
        <LButton variant="subtle" data-placement-state :disabled="e.locked || (!item.known?.length && !Object.keys(item.selected).length)"
          :title="item.known?.length?actions.state:item.known?t('native.placementNoStates'):t('native.stateUnknown',{id:item.id})" @click="open('state',item.index)">{{ actions.state }}</LButton>
        <LButton v-if="info.weighted" data-placement-weight variant="subtle" :disabled="e.locked || !info.supported"
          @click="open('weight',item.index)">{{ t('native.weight') }} {{ item.weight??'—' }}</LButton>
        <LButton v-if="item.single" data-placement-single variant="subtle" :disabled="e.locked" @click="open('single',item.index)">{{ actions.single }}</LButton>
        <LButton v-if="item.removable" data-placement-remove variant="subtle" icon="trash" icon-only :label="actions.remove" :disabled="e.locked" @click="open('remove',item.index)"/>
      </div>
    </div>
    <header>
      <h3>{{ t('native.placementConditions') }}</h3>
      <LButton variant="subtle" data-placement-condition :disabled="e.locked" @click="open('may_replace')">{{ t('native.placementCondition') }}</LButton>
    </header>
    <div class="conditions">
      <button v-for="row of info.active" :key="row.key+(row.face??'')" type="button" :data-condition="row.key"
        :disabled="e.locked" @click="open(row.key,0,row.face)">
        <span>{{ actions[row.key] }}<b v-if="row.face"> ({{ row.face }})</b></span><code>{{ summary(row.value) }}</code>
      </button>
    </div>
    <LDialog class="bedrock-edit" v-model="show" :title="isRule?t('native.placementCondition'):actions[action]" :close-on-backdrop="false">
      <form class="placement-form" @submit.prevent="apply">
        <code v-if="!isRule && action!=='add'">{{ current?.id }}</code>
        <template v-if="isRule">
          <label>{{ t('native.placementField') }}
            <LSelect data-placement-field :model-value="action" :options="ruleOptions" :label="t('native.placementField')" @update:model-value="select"/>
          </label>
          <label v-if="attach(action)">{{ t('native.placementFace') }}
            <LSelect data-placement-face :model-value="face" :options="faces" :label="t('native.placementFace')" @update:model-value="select"/>
          </label>
        </template>
        <template v-if="action==='add' || action==='set'">
          <small v-if="action==='add' && !info.weighted">{{ t('native.placementWrap') }}</small>
          <BlockChoice v-model="name" data-placement-block :label="t('native.orePlace')" :picker="picker"/>
        </template>
        <label v-if="action==='weight' || action==='add'">{{ t('native.weight') }}
          <LInput v-model="value" data-placement-value :label="t('native.weight')"/>
        </label>
        <small v-if="action==='single'">{{ t('native.placementUnwrapHint') }}</small>
        <small v-if="action==='remove'">{{ t('native.placementRemoveHint') }}</small>
        <label v-if="isState">{{ t('native.placementKey') }}
          <LSelect data-placement-key :model-value="key" :options="keys" :label="t('native.placementKey')" @update:model-value="select"/>
        </label>
        <LSwitch v-if="existing!==undefined" v-model="clear" data-placement-clear :label="t('native.placementUnset')"/>
        <template v-if="!clear">
          <label v-if="isState && values.length">{{ t('native.placementValue') }}
            <LSelect v-model="value" data-placement-state-value :options="values" :label="t('native.placementValue')"/>
          </label>
          <template v-if="isList">
            <div v-for="(_,i) in list" :key="i" class="block-row">
              <BlockChoice v-model="list[i]" :data-condition-item="i" :label="actions[action]" :picker="picker"/>
              <LButton icon="trash" icon-only variant="subtle" :label="t('common.remove')" :disabled="list.length===1" @click="list.splice(i,1)"/>
            </div>
            <LButton icon="plus" data-placement-more :disabled="list.length>=256" @click="list.push('')">{{ t('native.placementMore') }}</LButton>
          </template>
          <template v-else-if="action==='min_sides_must_attach'">
            <small>{{ t('native.placementSideNote') }}</small>
            <LInput v-model="value" data-placement-value :label="actions[action]"/>
          </template>
          <LSwitch v-else-if="isRule" v-model="enabled" data-placement-enabled :label="t('native.placementBoolean')"/>
          <template v-if="advanced">
            <small>{{ t('native.placementFormat') }}</small>
            <LSwitch v-model="raise" data-placement-format :label="t('native.placementUpgrade')"/>
          </template>
        </template>
        <small v-else-if="action==='may_replace'">{{ t('native.placementUnbound') }}</small>
        <code v-if="preview.json" data-placement-output>{{ preview.json }}</code>
        <small v-if="preview.error || issue || preview.warning">{{ issue || preview.error || preview.warning }}</small>
        <div class="l-dialog-actions">
          <LButton @click="show=false">{{ t('common.cancel') }}</LButton>
          <LButton type="submit" variant="primary" data-placement-apply :disabled="!!preview.error || e.locked">{{ t('native.apply') }}</LButton>
        </div>
      </form>
    </LDialog>
  </section>
</template>

<style scoped>
.placement,.placement-form,.placed>div,.conditions{display:grid;gap:7px;grid-template-columns:minmax(0,1fr)}
.placement-form label:not(.l-switch,.l-check){display:grid;grid-template-columns:84px minmax(0,1fr);align-items:center;gap:8px;min-width:0;font-size:12px;color:var(--l-text-2)}
.placement-form>:is(.l-switch,.l-check){justify-self:start}
header,.actions{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
h3{font-size:12px;margin:0 auto 0 0}
.choice{border:1px solid var(--l-line);border-radius:7px;padding:10px}
.placed{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px;padding:4px 6px 8px}
.placed :deep(img),.placed :deep(.thumbnail){width:33px;height:33px}
.placed>div{gap:3px}
code,small,b{overflow-wrap:anywhere}
code,b{font:12px/1.5 var(--l-mono)}
small{color:var(--l-text-2);font-size:11.5px;line-height:1.55}
.share{height:4px;border-radius:3px;background:var(--l-line);margin:2px 6px 8px;overflow:hidden}
.share i{display:block;height:100%;background:var(--l-accent)}
.actions :last-child[data-placement-remove]{margin-left:auto}
.conditions{gap:2px}
.conditions button,.block-row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:7px}
.conditions button{border:0;color:inherit;background:transparent;cursor:pointer;font-size:12px;text-align:start;padding:7px 10px;grid-template-columns:minmax(0,36%) minmax(0,1fr);border-radius:4px}
.conditions button:enabled:hover{background:color-mix(in srgb,var(--l-text) 6%,transparent)}
.conditions code{color:var(--l-text-2)}
.placement-form{gap:10px;font-size:12px}
.placement-form code{padding:7px;border-radius:4px;background:var(--canvas);max-height:130px;overflow:auto}
</style>
