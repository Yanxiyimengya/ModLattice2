<script setup lang="ts">
import {computed,ref} from 'vue';
import {LButton,LDialog,LInput} from 'lattice-ui';
import {t,display,diagnostic,locale} from '../../electron/i18n';
import {lessonId,lessonLimit,type Lesson,type ManualResult} from '../../electron/application/scriptHelp';
import LessonBody from './LessonBody.vue';

const props=defineProps<{source?:Lesson;member?:string;manual:ManualResult}>();
const emit=defineEmits<{close:[];saved:[snapshot:ManualResult,id:string]}>();
const lang=locale();
const initial=props.source?.text??(props.member?'# '+props.member+'\n\n['+props.member+'](#api/'+props.member+')\n\n':'# ');
const id=ref(props.source?.id??''),source=ref(initial);
const busy=ref(false),error=ref(''),confirm=ref(false),generation=ref(0);
const dirty=computed(()=>source.value!==initial||id.value!==(props.source?.id??''));
const conflict=computed(()=>props.source&&props.manual.lessons.find(p=>p.id===id.value)?.hash!==props.source.hash);
const validation=computed(()=>{
  if(conflict.value)return t('reference.conflict');
  if(!props.source&&props.manual.lessons.some(p=>p.id===id.value))return t('reference.duplicate');
  if(id.value&&!lessonId.test(id.value))return t('reference.hint');
  if(!source.value.trim()||new TextEncoder().encode(source.value).length>lessonLimit)return t('reference.invalid');
  return '';
});
function cancel(dismissed=false){
  if(dismissed)generation.value++;
  if(busy.value)return;
  if(!dirty.value)emit('close');
  else confirm.value=true;
}
async function save(){
  if(!dirty.value||!id.value||validation.value||busy.value)return;
  busy.value=true;
  error.value='';
  try{
    const result=await window.desktop.scriptManual({locale:lang,action:'save',id:id.value,text:source.value,expected:props.source?.hash??null});
    if(result)emit('saved',result,id.value+'.md');
  }catch(e){error.value=display(diagnostic(e));}
  finally{busy.value=false;}
}
defineExpose({canLeave(){
  if(!busy.value&&dirty.value)confirm.value=true;
  return !busy.value&&!dirty.value;
}});
</script>
<template>
  <LDialog :key="generation" :model-value="true" :title="t('reference.draft')" class="manual-editor" @update:model-value="cancel(true)">
    <div class="edit-body" @keydown.ctrl.s.prevent.stop="save">
      <div class="name">
        <LInput v-model="id" :label="t('reference.filename')" :placeholder="t('reference.filename')" :disabled="!!props.source||busy" data-page-id/>
        <small>{{ props.source?t('reference.override'):t('reference.hint') }}</small>
      </div>
      <div class="split">
        <textarea v-model="source" :aria-label="t('reference.manual')" :disabled="busy" spellcheck="false" data-md-edit/>
        <div class="preview" :aria-label="t('reference.preview')"><LessonBody :source="source"/></div>
      </div>
      <footer>
        <template v-if="confirm">
          <span>{{ t('reference.confirm') }}</span>
          <LButton @click="confirm=false">{{ t('common.cancel') }}</LButton>
          <LButton variant="danger" @click="emit('close')">{{ t('reference.discard') }}</LButton>
        </template>
        <template v-else>
          <span role="alert">{{ validation||error }}</span>
          <LButton @click="cancel()" :disabled="busy">{{ t('common.cancel') }}</LButton>
          <LButton icon="save" variant="primary" data-md-save :disabled="busy||!!validation||!id||!dirty" @click="save">{{ t('reference.save') }}</LButton>
        </template>
      </footer>
    </div>
  </LDialog>
</template>
<style scoped>
.manual-editor{width:min(1100px,94vw);}
.edit-body{display:grid;gap:12px;grid-template-rows:auto minmax(0,1fr) auto;height:min(640px,calc(100dvh - 145px));}
.name,footer{display:flex;align-items:center;gap:10px;}
.name>div {flex:0 1 300px;}
.split{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;min-height:0;}
textarea,.preview{min-height:0;min-width:0;overflow:auto;overscroll-behavior:contain;}
textarea{resize:none;padding:13px;border:1px solid var(--l-line-strong);background:var(--l-bg);color:var(--l-text);font:14px/1.6 Consolas,monospace;border-radius:var(--l-radius);user-select:text;}
textarea:focus{outline:1px solid var(--l-accent);}
footer span{flex:1;color:var(--l-accent-amber);}
@media(max-width:700px){.split{grid-template-columns:1fr;grid-template-rows:1fr 1fr;}}
</style>
