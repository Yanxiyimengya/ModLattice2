<script setup lang="ts">
import {array,read,record} from '../../../electron/serialization/values';
import {computed,ref,watch,nextTick} from 'vue';
import {LButton,LIcon,LInput,LSelect} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {object} from '../../../electron/platforms/bedrock/bedrock';
import {combinations,type Data} from '../../../electron/platforms/bedrock/entities/schema';
import {entityMatches} from './choices';
import {label,type EntityEditor} from './editor';
import Preview from '../Preview.vue';
import FilterTree from './FilterTree.vue';
import TransportButton from '../animation/TransportButton.vue';
import {useEntityPlayback} from './playback';

const {editor:e}=defineProps<{editor:EntityEditor}>();
const {choice,options,pose,playing,toggle}=useEntityPlayback(e);
const host=ref<HTMLElement>();
const search=ref('');
const height=ref<number>();
const tools=['groups','events'] as const;
const dock=computed(()=>e.filter?'filters':e.page==='groups'||e.page==='events'?e.page:undefined);
const collection=computed(()=>Object.keys(e.data[e.page]??{}).filter(k=>k.toLowerCase().includes(search.value.trim().toLowerCase())||
  e.groupMode&&Object.keys(e.data.groups[k]??{}).some(id=>entityMatches(id,search.value))));
watch(()=>e.page,()=>{search.value='';});
function newDefinition(){
  if(e.page==='groups'||e.page==='events')e.addNamed(e.page);
  search.value='';
  void nextTick(()=>{const el=document.querySelector<HTMLInputElement>('[data-mob-name] input');el?.focus();el?.select();});
}
let resize:{y:number;start:number;pointer:number}|undefined;
function start(event:PointerEvent){
  if(event.button!==0)return;
  const el=event.currentTarget as HTMLElement;
  resize={y:event.clientY,start:el.parentElement!.offsetHeight,pointer:event.pointerId};
  el.setPointerCapture(event.pointerId);
}
function move(event:PointerEvent){
  if(resize?.pointer===event.pointerId)height.value=Math.max(115,Math.min(host.value!.clientHeight-92,resize.start+resize.y-event.clientY));
}
function close(){
  if(e.filter)e.filter=undefined;
  else e.open('overview');
}
function conditionText(value:Data){
  const mode=combinations.find(k=>Array.isArray(value?.[k]));
  if(mode)return label(mode)+' / '+array(value[mode]).length;
  if(!value?.test)return label('filters');
  const subject=value.subject&&value.subject!=='self'?value.subject+'.':'';
  return subject+(value.domain??value.test)+' '+(value.operator??'==')+' '+String(value.value??'');
}
function summary(row:Data){
  if(!object(row))return [];
  const lines:{kind:string;text:string}[]=[];
  if(row.filters)lines.push({kind:'filter',text:conditionText(record(row.filters))});
  for(const op of ['add','remove'])
    for(const group of array(read(row,op,'component_groups')))lines.push({kind:op,text:(op==='add'?'+ ':'− ')+group});
  for(const [k,v] of Object.entries(row.set_property??{}))lines.push({kind:'assign',text:k+' = '+String(v)});
  if(row.queue_command)lines.push({kind:'command',text:String(read(row,'queue_command','command')??'queue_command')});
  if(row.trigger)lines.push({kind:'trigger',text:'→ '+(read(row,'trigger','event')??row.trigger)});
  return lines;
}
function commit(){
  const el=document.activeElement;
  if(el instanceof HTMLInputElement&&el.closest('.mob-inspector'))el.blur();
}
</script>
<template>
  <section ref="host" class="entity-workspace" @pointerdown.capture="commit" :data-mob-section="e.page">
    <Preview entity :session="e.session" :resource="e.path" :model="e.look.path" :model-id="e.look.id"
      :material="e.look.texture" :material-image="e.look.image" :material-method="e.look.method" :draft="e.look.draft"
      :collision="e.collision" :motion-pose="pose" :standalone="false"/>
    <LButton v-if="e.external && (e.look.localModel && !e.look.path || e.look.localTexture && !e.look.image)"
      class="missing-look" variant="subtle" icon="folder" @click="e.open('appearance')">
      {{ label(e.look.invalidModel||e.look.invalidTexture?'invalidRef':'unavailable') }}
    </LButton>
    <section class="mob-dock" :data-dock="dock" :style="{height:dock?(height?height+'px':'38%'):undefined}">
      <div v-if="dock" class="mob-resize" tabindex="0" role="separator" aria-orientation="horizontal" :aria-label="t('motion.resize')"
        @pointerdown.prevent="start" @pointermove="move" @lostpointercapture="resize=undefined" @dblclick="height=undefined"
        @keydown.up.prevent="height=($event.currentTarget as HTMLElement).parentElement!.offsetHeight+24"
        @keydown.down.prevent="height=($event.currentTarget as HTMLElement).parentElement!.offsetHeight-24"/>
      <div class="mob-bar">
        <LButton v-for="k in tools" :key="k" :data-mob-tool="k" variant="subtle" :icon="k==='events'?'command':'folder'"
          :aria-pressed="dock===k" :disabled="!e.id" @click="dock===k?close():e.open(k)">
          {{ label(k) }} <small>{{ Object.keys(e.data[k]).length }}</small>
        </LButton>
        <strong v-if="e.filter">{{ label('filters') }}</strong>
        <i/>
        <div v-if="options.length>1 && e.look.path" class="mob-transport">
          <TransportButton :name="playing?'pause':'play'" :label="t(playing?'ac.pause':'ac.play')" @click="toggle"/>
          <LSelect v-model="choice" data-mob-clip :options="options" :label="label('clip')" :title="label('clip')"/>
        </div>
        <LButton v-if="dock" variant="subtle" icon-only icon="close" data-mob-close :label="t('common.close')" @click="close"/>
      </div>
      <fieldset v-if="e.filter" :disabled="e.locked" class="mob-filter-pane">
        <FilterTree :editor="e" :path="e.filter.path" :value="e.filterValue" :subject="e.filter.subject" expanded/>
      </fieldset>
      <template v-else-if="e.page==='groups'||e.page==='events'">
        <div class="mob-tools">
          <LInput v-model="search" icon="search" :label="label('search')" :placeholder="label('search')"/>
          <LButton data-mob-new icon="plus" :disabled="e.locked" variant="subtle" icon-only :label="label(e.groupMode?'newGroup':'newEvent')" :title="label(e.groupMode?'newGroup':'newEvent')" @click="newDefinition"/>
          <LButton v-if="e.groupMode" data-mob-add-component icon="plus" :disabled="e.locked||!e.group" variant="subtle" @click="e.picking=true">{{ t('components.add') }}</LButton>
        </div>
        <div class="mob-panes">
          <div class="mob-list">
            <button v-for="id in collection" :key="id" :title="id" :data-mob-row="id" :aria-pressed="id===(e.groupMode?e.group:e.event)"
              @click="e.choose(e.groupMode?'groups':'events',id)">
              <LIcon :name="e.groupMode?'folder':'command'"/><strong>{{ id }}</strong>
              <small v-if="e.groupMode">{{ Object.keys(e.data.groups[id]??{}).length }}</small>
            </button>
            <p v-if="!collection.length">{{ label('emptyList') }}</p>
          </div>
          <div v-if="e.groupMode && e.group" class="mob-list">
            <button v-for="key in Object.keys(e.components)" :key="key" :aria-pressed="key===e.component" :data-group-component="key"
              :title="key" @click="e.choose('inGroup',key)">
              <LIcon name="layers"/><strong>{{ label(key) }}</strong><code>{{ key }}</code>
            </button>
            <p v-if="!e.component">{{ label('emptyList') }}</p>
          </div>
          <div v-if="!e.groupMode && e.event" class="mob-list">
            <button v-for="(row,i) in e.actionTree" :key="i" class="mob-branch" :style="{'--indent':Math.min(row.depth,8)*12+'px'}" :data-mob-action="i" :aria-pressed="row===e.action" @click="e.branch=i">
              <LIcon name="command"/>
              <span>
                {{ row.depth?label(row.sequence)+' / '+(row.index+1):e.event }}
                <small v-if="row.sequence==='randomize'">{{ label('weight') }} {{ row.value.weight??1 }}</small>
                <code v-for="(line,j) in summary(row.value)" :key="j" :class="line.kind" :title="line.text">{{ line.text }}</code>
              </span>
            </button>
          </div>
        </div>
      </template>
    </section>
  </section>
</template>
<style scoped src="./workspace.css"></style>
