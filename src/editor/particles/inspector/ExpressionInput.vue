<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { label, type Scalar } from './fields';
import { Molang } from '../sim/molang';
import { numeric } from './parameters';
import { useInspector } from './context';

const props = defineProps<{value:Scalar;title:string;disabled?:boolean}>();
const emit = defineEmits<{ change:[value:Scalar] }>();
const { curves } = useInspector();
const el = ref<HTMLTextAreaElement>();
const draft = ref(String(props.value));
const focused = ref(false);
const token = ref('');
const index = ref(0);
watch(()=>props.value,value=>{draft.value=String(value);token.value='';});
const suggestions = computed(()=>{
  if (!token.value) return [];
  const list = ['particle_age','particle_lifetime','emitter_age','emitter_lifetime',
    ...[1,2,3,4].flatMap(i=>['particle_random_'+i,'emitter_random_'+i])].map(id=>'variable.'+id);
  return [...curves.value,...list,'math.random','math.lerp','math.clamp','math.sin','math.cos','math.sqrt','math.floor','math.mod']
    .map(v=>token.value.startsWith('v.') ? v.replace(/^variable\./,'v.') : v.replace(/^v\./,'variable.'))
    .filter(v=>v.startsWith(token.value) && v!==token.value).slice(0,6);
});
const warning = computed(()=>{
  const vm = new Molang();
  vm.compile(draft.value);
  return vm.warnings.size>0;
});
function suggest() {
  const end = el.value!.selectionStart;
  token.value = draft.value.slice(0,end).match(/\b(?:v|variable|math)\.[\w.]*$/i)?.[0].toLowerCase() ?? '';
  index.value=0;
}
async function complete(value:string) {
  const node = el.value!;
  const start = node.selectionStart-token.value.length;
  node.setRangeText(value,start,node.selectionEnd,'end');
  draft.value=node.value;
  token.value='';
  await nextTick();
  node.focus();
}
function commit() {
  focused.value=false;
  token.value='';
  const raw=draft.value;
  if (!raw.trim() || props.disabled) { draft.value=String(props.value);return; }
  if (raw===String(props.value)) return;
  const n = Number(raw);
  emit('change',numeric.test(raw) && Math.abs(n)<=Number.MAX_SAFE_INTEGER ? n : raw);
}
function key(event:KeyboardEvent) {
  if (event.isComposing) return;
  const items=suggestions.value;
  if (event.key==='Escape') {
    event.preventDefault();
    if (items.length) token.value='';
    else { draft.value=String(props.value);el.value!.value=draft.value;el.value?.blur(); }
  } else if (items.length && ['ArrowDown','ArrowUp','Tab'].includes(event.key)) {
    event.preventDefault();
    if (event.key==='Tab') void complete(items[index.value]);
    else index.value=(index.value+(event.key==='ArrowUp'?-1:1)+items.length)%items.length;
  } else if (event.key==='Enter' && !event.shiftKey) {
    event.preventDefault();
    el.value?.blur();
  } else if (event.ctrlKey && event.code==='Space') { event.preventDefault();suggest(); }
  else if (['Home','End','ArrowLeft','ArrowRight'].includes(event.key)) token.value='';
}
</script>
<template>
  <div class="expression-input">
    <textarea ref="el" v-model="draft" rows="1" class="l-field" spellcheck="false" :aria-label="title" :disabled="disabled"
              @focus="focused=true" @change="commit" @blur="focused && commit()" @input="suggest" @click="token=''" @keydown.stop="key"/>
    <div v-if="focused && suggestions.length" class="hints" role="listbox" :aria-label="label('variables')">
      <button v-for="(item,i) in suggestions" :key="item" type="button" role="option" :aria-selected="index===i"
              @mousedown.prevent="complete(item)">{{ item }}</button>
    </div>
    <small v-if="warning">{{ label('uncertain') }}</small>
  </div>
</template>
<style scoped>
.expression-input { min-width:0; flex:1; }
textarea.l-field { display:block; width:100%; padding:5px 6px; resize:vertical; box-sizing:border-box; white-space:pre-wrap;
  field-sizing:content; height:auto; min-height:var(--l-control-h); max-height:145px; overflow:auto; font:12px/1.45 var(--l-mono); color:var(--l-text); }
textarea:focus { outline:1px solid var(--l-accent); outline-offset:-1px; }
.hints { display:grid; grid-template-columns:minmax(0,1fr); margin-top:3px; }
.hints button { font:11px var(--l-mono); padding:4px; color:var(--l-text-2); text-align:left; overflow-wrap:anywhere; }
.hints button:hover,.hints button[aria-selected=true] { color:var(--l-accent);background:var(--l-accent-soft); }
small { white-space:normal; font:11px/1.4 var(--l-font); color:var(--l-accent-amber); }
</style>
