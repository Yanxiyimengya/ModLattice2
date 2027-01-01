<script setup lang="ts">
import {computed,ref,onBeforeUnmount,onMounted,nextTick} from 'vue';
import {LButton,LInput,LSelect,LNumber,LDialog} from 'lattice-ui';
import {t,type SimpleKey} from '../../../electron/i18n';
import {actors,compileStep,parseStep,step,type Action} from '../../../electron/platforms/bedrock/native/quest';
import {decode,encode,isTest,numbered,questTree} from '../../../electron/platforms/bedrock/native/questBlocks';
import {type Block} from '../../../electron/composition/tree';
import {versionNumber} from '../../../electron/platforms/bedrock/compatibility/target';
import {sceneTags,words} from './quest';
import type {NativeEditor} from './editor';
import {board} from '../composition/board';
import BlockWorkspace from '../composition/BlockWorkspace.vue';
import QuestValue from './QuestValue.vue';

const p=defineProps<{editor:NativeEditor;npc?:boolean;lines?:string[];index?:number;initial?:Action;hud?:string;disabled?:boolean}>();
const emit=defineEmits<{apply:[lines:string[]];cancel:[]}>();
const l=computed(words),npc=!!p.npc;
const input=p.hud?[compileStep({...step(p.initial??'title',false),id:p.hud},false)!]:p.lines??[];
const {model,create}=questTree(l.value,npc,input,!!p.hud);
const view=board(model),version=p.editor.state?.version;
const list=computed(()=>view.tree.slots.commands);
const message=ref(''),savedPath=p.editor.path;
const word=(id:string)=>id==='remove'?t('common.remove'):t(('loot.'+id) as SimpleKey);
const title=(id:string)=>l.value[id as 'condition'|'raw'|'action'];
const ids=['initiator','self','nearest','all','random'] as const;
const who=computed(()=>actors.map((value,i)=>({value,label:l.value[ids[i]]+' / '+value})).slice(npc?0:1));
const row=computed(()=>{void view.tree;return model.row(view.selected)});
const block=computed(()=>row.value?.depth?row.value.block:undefined);
const k=computed(()=>block.value?.type??'');
const selected=computed(()=>row.value?.depth===2?model.row(row.value.parent)?.block:block.value);
const resource=computed(()=>['open','change'].includes(k.value)?'dialogue':k.value==='function'?'function':
  k.value==='playsound'?'sound':['give','clear','item','noItem'].includes(k.value)?'stack':undefined);
const objective=computed(()=>/Score$|^score$/.test(k.value));
const tag=computed(()=>/tag$/i.test(k.value));
const label=computed(()=>tag.value?l.value.tagName:resource.value?l.value.pick:objective.value?l.value.objective:l.value.text);
const knownTags=computed(()=>sceneTags(p.editor.data?.body?.scenes));
const hints=computed(()=>{
  const names=new Set(knownTags.value);
  for(const b of list.value)for(const v of [b,...(b.slots.when??[])])
    if(/tag$/i.test(v.type)&&v!==block.value&&v.params.id)names.add(String(v.params.id));
  return [...names];
});
const stale=computed(()=>version!==p.editor.state?.version||p.editor.path!==savedPath);
const output=computed(()=>list.value.map(b=>encode(b,npc)));
const old=computed(()=>versionNumber(p.editor.target.version)<versionNumber('1.19.50'));
const issues=computed(()=>{
  const problems=new Map<string,string>();
  list.value.forEach((b,i)=>{
    const line=output.value[i];
    if(!line)problems.set(b.id,l.value.incomplete);
    else if(old.value&&b.type!=='raw'&&line.replace(/^\//,'').startsWith('execute '))problems.set(b.id,l.value.scope);
  });
  return problems;
});
const valid=computed(()=>!p.disabled&&!stale.value&&!p.editor.locked&&!issues.value.size&&(list.value.length>0||input.length>0));
const current=computed(()=>selected.value&&encode(selected.value,npc));
const convertible=computed(()=>k.value==='raw'?!!parseStep(String(block.value?.params.id),npc):!!current.value);
function update(key:string,value:string|number){
  const b=block.value;
  if(b&&b.params[key]!==value)model.update(b.id,{...b.params,[key]:value});
}
function convert(){
  const owner=selected.value;
  if(!owner||!current.value||!convertible.value)return;
  const tree=model.getTree(),i=list.value.indexOf(owner);
  const next=owner.type==='raw'?decode(model.registry,current.value,npc):model.registry.create('raw',{id:current.value});
  tree.slots.commands[i]={...next,id:owner.id};
  view.selected=owner.id;model.set(tree);
}
function submit(){
  if(!valid.value){message.value=l.value.incomplete;return;}
  emit('apply',output.value as string[]);
}
function history(ev:KeyboardEvent){
  if(!ev.ctrlKey&&!ev.metaKey||ev.target instanceof HTMLInputElement)return;
  const key=ev.key.toLowerCase();
  if(key!=='z'&&key!=='y')return;
  ev.preventDefault();ev.stopPropagation();
  if(key==='y'||ev.shiftKey)model.redo();else model.undo();
}
const caption=(b:Block)=>String(b.params.id||'…')+(numbered(b.type)?' × '+b.params.count:'');
model.onChange(()=>message.value='');
onMounted(()=>{
  if(!p.hud)p.editor.commitAction=submit;
  const first=list.value[p.index??list.value.length-1];
  if(first){
    view.selected=first.id;
    nextTick(()=>document.querySelector('.quest-dialog [aria-selected=true][data-block]')?.scrollIntoView({block:'nearest'}));
  }
});
onBeforeUnmount(()=>{if(p.editor.commitAction===submit)p.editor.commitAction=undefined});
</script>
<template>
  <LDialog :model-value="true" class="quest-dialog" :title="hud?l.run:l.actions" @update:model-value="!$event&&emit('cancel')">
    <div class="composer" data-quest-editor :data-hud="!!hud" @keydown="history">
      <div class="bench">
        <BlockWorkspace :board="view" :word="word" :title="title" :create="create" :issues="issues" :locked="stale||editor.locked"
          :library-ratio="hud ? 26 : 36" @reject="message=$event" @select="message=''">
          <template #body="{row,definition}">
            <strong>{{ definition.label }}</strong>
            <span class="value" :title="caption(row.block)">{{ caption(row.block) }}</span>
            <small v-if="row.block.params.actor">{{ row.block.params.actor }}</small>
          </template>
          <template #empty>{{ l.start }}</template>
        </BlockWorkspace>
        <aside>
          <slot/>
          <template v-if="block">
            <div class="head">
              <strong>{{ model.registry.get(k).label }}</strong>
              <LButton v-if="!hud&&!isTest(k)" data-quest-mode variant="subtle" :icon="k==='raw'?'layers':'code'" :disabled="!convertible"
                icon-only :label="k==='raw'?l.actions:l.raw" :title="k==='raw'?l.actions:l.raw" @click="convert"/>
              <LButton v-if="model.canRemove(block.id)" icon="trash" icon-only variant="subtle" :label="word('remove')" @click="model.remove(block.id)"/>
            </div>
            <div :key="block.id" class="fields" :data-selected="k">
              <LInput v-if="k==='raw'" data-quest-source :model-value="String(block.params.id)" :label="l.raw" @update:model-value="update('id',$event)"/>
              <template v-else>
                <LSelect v-if="!isTest(k)" data-quest-actor :model-value="String(block.params.actor)" :label="l.actor" :options="who" @update:model-value="update('actor',String($event))"/>
                <QuestValue :editor="editor" :kind="resource" :label="label" :hints="tag?hints:undefined" :model-value="String(block.params.id)" @update:model-value="update('id',$event)"/>
                <template v-if="numbered(k)">
                  <small>{{ l.count }}</small>
                  <LNumber data-quest-count :model-value="Number(block.params.count)" :label="l.count"
                    :min="k==='setScore'||k==='score'?-2147483648:k.endsWith('Score')?0:1" :max="k==='give'?32767:2147483647" :precision="0" @update:model-value="update('count',Number($event))"/>
                </template>
                <small v-if="objective">{{ l.requires }}</small>
              </template>
            </div>
          </template>
          <small v-else>{{ l.start }}</small>
          <small v-if="selected&&issues.has(selected.id)" role="alert">{{ issues.get(selected.id) }}</small>
          <code v-if="current" data-quest-output>{{ current }}</code>
        </aside>
      </div>
      <div class="l-dialog-actions">
        <LButton icon="reset" :title="t('commands.undo')" icon-only :label="t('commands.undo')" :disabled="!view.tree||!model.canUndo" @click="model.undo()"/>
        <LButton icon="reset" class="redo" :title="t('commands.redo')" icon-only :label="t('commands.redo')" :disabled="!view.tree||!model.canRedo" @click="model.redo()"/>
        <small v-if="stale||message" role="alert">{{ stale?l.revision:message }}</small>
        <span style="flex:1"/>
        <LButton @click="emit('cancel')">{{ t('common.cancel') }}</LButton>
        <LButton variant="primary" data-quest-apply :disabled="!valid" icon="check" @click="submit">{{ hud?l.append:t('native.apply') }}</LButton>
      </div>
    </div>
  </LDialog>
</template>
<style scoped>
:global(dialog.quest-dialog){width:min(clamp(680px,72vw,1320px),calc(100vw - var(--l-dialog-margin) * 2))}
.bench{display:grid;grid-template-columns:minmax(0,1fr) clamp(205px,28%,290px);height:min(clamp(360px,64dvh,780px),max(240px,100dvh - 160px));border:1px solid var(--l-line);border-radius:6px;overflow:hidden}
aside,.fields{min-width:0;display:grid;grid-template-columns:minmax(0,1fr);align-content:start;gap:10px}
aside{padding:12px;border-left:1px solid var(--l-line);overflow:auto}
@container library (width >= 210px){
  .composer[data-hud=false] :deep(.piece-group){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px 5px}
  .composer[data-hud=false] :deep(.piece-group h4){grid-column:1/-1}
  .composer[data-hud=false] :deep(.piece-group .l-button){padding-inline:9px;gap:5px}
}
.head{display:flex;align-items:center;gap:5px}
.head strong{flex:1}
small,code{color:var(--l-text-2);font-size:12px}
code{font-family:var(--l-mono);overflow-wrap:anywhere;padding:8px;background:var(--l-surface);user-select:text;white-space:pre-wrap}
.redo :deep(svg){transform:scaleX(-1)}
.value{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:var(--l-input);padding:3px 6px;border-radius:4px}
strong{white-space:nowrap;font-size:13px}
[role=alert]{color:var(--l-danger)}
</style>
