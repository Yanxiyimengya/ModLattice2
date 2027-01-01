<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {LButton} from 'lattice-ui';
import {t} from '../../electron/i18n';
import {highlight} from '../agent/highlight';
import DOMPurify from 'dompurify';

const props=defineProps<{source:string;language?:string}>();
const copied=ref(false),error=ref(false);
watch(()=>props.source,()=>{copied.value=error.value=false;});
const markup=computed(()=>{
  const source=props.source;
  if(source.length>12000)return '';
  const html=highlight(source,props.language??'typescript');
  return html?DOMPurify.sanitize(html,{ALLOWED_TAGS:['span'],ALLOWED_ATTR:['class']}):'';
});
async function copy(){
  try{await navigator.clipboard.writeText(props.source);copied.value=true;error.value=false;}
  catch{error.value=true;}
}
</script>
<template>
  <div class="sample">
    <LButton :icon="copied?'check':'copy'" variant="subtle" icon-only :label="copied?t('reference.copied'):t('reference.copy')" @click="copy"/>
    <span v-if="error" role="alert">{{ t('reference.copyError') }}</span>
    <pre><code v-if="markup" v-html="markup"/><code v-else>{{ source }}</code></pre>
  </div>
</template>
<style scoped>
.sample { position:relative; background:var(--l-bg); border-radius:var(--l-radius); margin:8px 0 16px; }
.sample button { position:absolute; right:4px; top:4px; }
pre { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; padding:12px 36px 12px 14px; }
code { font:13px/1.7 Consolas,monospace; color:var(--l-text); }
.sample :deep(.hljs-keyword), .sample :deep(.hljs-built_in) { color:var(--l-accent-violet); }
.sample :deep(.hljs-string) { color:var(--l-accent-teal); }
.sample :deep(.hljs-number),.sample :deep(.hljs-type) { color:var(--l-accent-amber); }
.sample :deep(.hljs-comment) { color:var(--l-muted); }
</style>
