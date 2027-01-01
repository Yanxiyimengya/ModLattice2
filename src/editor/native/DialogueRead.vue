<script setup lang="ts">
import { read as field, record } from '../../../electron/serialization/values';
import {computed,ref} from 'vue';
import {LButton} from 'lattice-ui';
import {list} from '../../../electron/platforms/bedrock/native/check';
import {writableScene} from '../../../electron/platforms/bedrock/native/dialogue';
import {sceneText,summary,words} from './quest';
const props=defineProps<{scenes:unknown[];initial:number}>();
const l=computed(words),current=ref(props.initial),history=ref<number[]>([]),next=ref<number>(),problem=ref('');
const scene=computed(()=>record(props.scenes[current.value]));
const trace=ref<string[]>([]),alternatives=ref<{name:string;action:string}[]>([]);
function resolve(name:string){
  const hits=props.scenes.flatMap((s,i)=>field(s,'scene_tag')===name?[i]:[]);
  if(hits.length===1)return hits[0];
  problem.value=l.value.noMatch+' / '+name;
}
function go(i:number){history.value.push(current.value);current.value=i;alternatives.value=[];}
function follow(name:string,action:string){
  const i=resolve(name);
  if(i===undefined)return;
  if(action==='change')next.value=i;else go(i);
}
function read(button:unknown){
  problem.value='';trace.value=list(field(button,'commands')).filter(c=>typeof c==='string');
  const links=trace.value.flatMap(c=>{
    const token=writableScene(c);
    return token?[{name:token.value,action:token.action,direct:/^\s*\/?dialogue\s/i.test(c)}]:[];
  });
  alternatives.value=[];
  if(links.length===1&&links[0].direct)follow(links[0].name,links[0].action);
  else alternatives.value=links;
}
function reset(index:number){current.value=index;trace.value=[];alternatives.value=[];problem.value='';next.value=undefined;}
</script>
<template>
  <div class="read" data-npc-read>
    <header>
      <LButton variant="subtle" icon="reset" :title="l.startOver" :label="l.startOver" icon-only @click="history=[];reset(initial)"/>
      <LButton variant="subtle" :disabled="!history.length" @click="reset(history.pop()??initial)">{{ l.back }}</LButton>
      <small>{{ l.only }}</small>
    </header>
    <section><b>{{ sceneText(scene?.npc_name) }}</b><p>{{ sceneText(scene?.text) }}</p>
      <LButton v-for="(b,i) in list(scene?.buttons)" :key="i" :data-read-button="i" @click="read(b)">{{ sceneText(field(b,'name')) }}</LButton>
    </section>
    <LButton v-if="next!==undefined" @click="go(next);next=undefined">{{ l.next }}</LButton>
    <small v-if="alternatives.length">{{ l.conditional }}</small>
    <LButton v-for="(a,i) in alternatives" :key="i" @click="follow(a.name,a.action)">{{ a.name }}</LButton>
    <small v-if="problem">{{ problem }}</small>
    <code v-for="(line,i) in trace" :key="i" :title="line">{{ summary(line,true) }}</code>
  </div>
</template>
<style scoped>
.read{padding:20px;max-width:560px;margin:auto;display:grid;gap:8px;overflow-wrap:anywhere}
header{display:flex;align-items:center;gap:8px}
small,code{color:var(--l-text-2)}
section{display:grid;gap:8px;background:var(--l-surface);border-radius:8px;padding:18px;border:1px solid var(--l-line)}
p{white-space:pre-wrap}
</style>
