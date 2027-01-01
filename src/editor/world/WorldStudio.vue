<script setup lang="ts">
import {onMounted,onBeforeUnmount,ref,shallowRef,nextTick} from 'vue';
import type {Catalog} from '../../../electron/platforms/bedrock/bedrock';
import SceneEditor from './SceneEditor.vue';

defineProps<{session:string;project:string;world:boolean;catalog:Catalog}>();
const emit=defineEmits<{close:[];failure:[]}>();
const editor=ref<InstanceType<typeof SceneEditor>>();
const target=shallowRef<HTMLElement>();
let popup:Window|undefined,themeObserver:MutationObserver|undefined,offClose:(()=>void)|undefined,disposed=false;
function focusScene(){if(popup&&!popup.closed)popup.focus();}
function leave(){return editor.value?.leave()??true;}
function setTitle(text:string){if(popup&&!popup.closed)popup.document.title=text;}
defineExpose({focusScene,leave});
async function openWindow(){
  const child=window.open('about:blank','modlattice-world','popup,width=1400,height=900');
  if(!child)throw Error('Window unavailable');
  try{
    const doc=child.document;
    popup=child;
    const styles:Promise<unknown>[]=[];
    for(const s of document.head.querySelectorAll('link[rel=stylesheet],style')){
      const copy=s.cloneNode(true) as HTMLLinkElement;
      if(s instanceof HTMLLinkElement){
        copy.href=s.href;
        styles.push(new Promise(resolve=>{copy.onload=copy.onerror=resolve;}));
      }
      doc.head.appendChild(copy);
    }
    const sync=()=>{
      for(const a of document.documentElement.attributes)doc.documentElement.setAttribute(a.name,a.value);
    };
    sync();themeObserver=new MutationObserver(sync);
    themeObserver.observe(document.documentElement,{attributes:true});
    offClose=window.desktop.onWorldClose(()=>{
      if(leave())emit('close');
    });
    await Promise.all(styles);
    if(disposed)return;
    target.value=doc.body;
    await nextTick();
    focusScene();
  }catch(e){themeObserver?.disconnect();throw e;}
}
onMounted(()=>openWindow().catch(()=>{emit('failure');emit('close');}));
onBeforeUnmount(()=>{disposed=true;themeObserver?.disconnect();offClose?.();});
</script>
<template>
  <Teleport v-if="target" :to="target">
    <SceneEditor ref="editor" :session="session" :project="project" :world="world" :catalog="catalog"
      @title="setTitle" @close="emit('close')"/>
  </Teleport>
</template>
