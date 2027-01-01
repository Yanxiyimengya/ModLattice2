<script setup lang="ts">
import {computed,ref} from 'vue';
import {LButton,LPropertyGroup} from 'lattice-ui';
import {functionLines} from '../../../electron/platforms/bedrock/native/quest';
import {t} from '../../../electron/i18n';
import CommandComposer from './CommandComposer.vue';
import {words,summary} from './quest';
import type {NativeEditor} from './editor';
import PuzzleOutline from '../composition/PuzzleOutline.vue';
const {editor:e}=defineProps<{editor:NativeEditor}>();
defineEmits<{open:[path:string]}>();
const l=computed(words),related=computed(()=>e.kind==='dialogue');
const file=computed(()=>related.value?e.linked:e.data);
const lock=computed(()=>related.value?e.linked?.locked||e.linked?.loading||e.linked?.error:e.locked);
const rows=computed(()=>functionLines(typeof file.value?.data==='string'?file.value.data:''));
const draft=ref<{lines:string[];i?:number;rev:number}>();
const show=ref(20);
function edit(i?:number){
  if(file.value&&!lock.value)draft.value={lines:rows.value.map(r=>r.command),i,rev:file.value.version};
}
function apply(value:string[]){
  const d=draft.value;
  if(!d||lock.value||file.value?.version!==d.rev)return;
  e.editFunction(value,d.rev,related.value);draft.value=undefined;
}
</script>
<template>
  <LPropertyGroup data-function-actions :label="l.actions">
    <div v-if="related&&e.linked" class="head">
      <LButton variant="subtle" icon="arrowUpRight" @click="$emit('open',e.linked.path)">{{ e.linked.id }}</LButton>
      <LButton icon="close" icon-only variant="subtle" :label="t('common.cancel')" @click="e.inspectLinked()"/>
    </div>
    <small>{{ l.runAs }}</small>
    <div class="pieces">
      <div class="piece" v-for="(row,i) in rows.slice(0,show)" :key="i">
        <PuzzleOutline :flat-top="!i"/>
        <LButton variant="subtle" :disabled="!!lock" :title="row.command" :data-line-edit="i" @click="edit(i)">{{ row.line }} / {{ summary(row.command,false) }}</LButton>
      </div>
    </div>
    <LButton v-if="show<rows.length" variant="subtle" @click="show+=30">{{ t('native.more') }}</LButton>
    <LButton icon="layers" data-function-add :disabled="!!lock||!file" @click="edit()">{{ l.blocks }}</LButton>
    <CommandComposer v-if="draft" :editor="e" :lines="draft.lines" :index="draft.i" :disabled="file?.version!==draft.rev||!!lock" @apply="apply" @cancel="draft=undefined"/>
  </LPropertyGroup>
</template>
<style scoped>
.head{display:flex;justify-content:space-between}
.piece{position:relative;--piece:var(--l-accent-steel)}
.piece .l-button{position:relative;justify-content:start;white-space:normal;overflow-wrap:anywhere;text-align:left;height:auto;width:100%;padding:9px}
.pieces{max-height:35vh;overflow:auto;padding:5px}
small{color:var(--l-text-2)}
</style>
