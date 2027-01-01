<script setup lang="ts">
import {resourceRegistry} from '../resources/propertyRegistry';
import ResourceField from '../resources/ResourceField.vue';
import {computed,onBeforeUnmount,ref,shallowRef,watch} from 'vue';
import {LButton,LInput,LMenu,LPropertyGroup,LPropertyInspector,LPropertyRow,type PropertyField,type PropertyGroup,type MenuItem} from 'lattice-ui';
import {msg,t} from '../../../electron/i18n';
import type {UIKind} from '../../../electron/platforms/bedrock/native/uiEdit';
import {logicalTexture} from '../../../electron/platforms/bedrock/native/uiData';
import {nativePicker} from './resources';
import {controlGroups,propertyValues} from './uiProperties';
import {useUIRelations} from './uiRelations';
import type {UIEditor} from './uiEditor';
import type {NativeEditor} from './editor';

const p=defineProps<{ui:UIEditor;editor:NativeEditor}>();
const emit=defineEmits<{create:[kind:UIKind,id:string];open:[path:string]}>();
const u=p.ui,n=computed(()=>u.selected);
const locked=computed(()=>p.editor.locked||!!n.value?.readOnly);
const rel=useUIRelations(u,locked);
const parentTemplate=computed(()=>{
  let current=n.value;
  while(current?.readOnly){
    if(current.template)return current.template;
    current=u.scene.nodes.get(current.parent);
  }
  return current?.template;
});
const canLocate=computed(()=>!!parentTemplate.value&&(u.scene.roots.some(root=>u.sceneNamespace+'.'+root.name===parentTemplate.value)||
  p.editor.catalog.objects.some(entry=>entry.kind==='uiScreen'&&entry.uiControls?.includes(parentTemplate.value!))));
const bindingPanel=ref<HTMLElement>();
watch(()=>rel.show,open=>{
  if(open)bindingPanel.value?.focus();
},{flush:'post'});
const picker=computed(()=>nativePicker(p.editor.catalog,'texture'));
const texture=computed(()=>logicalTexture(n.value?.artwork?.key??''));
const config=computed(()=>u.assets.configs.get(texture.value));
const parameter=ref('$'),argument=ref('');
const folded=ref(new Set<string>());
const axes=ref(false);
const pending=shallowRef<PropertyField>();
const base=computed(()=>n.value?controlGroups(u,n.value,axes.value,n.value.kind==='image'?picker.value:undefined):[]);
const groups=computed(()=>base.value.map(g=>({...g,collapsed:folded.value.has(g.id),
  fields:g.fields.map(f=>pending.value?.id===f.id?pending.value:f)})));
function collapse(next:PropertyGroup[]){
  for(const g of next){
    if(g.collapsed)folded.value.add(g.id);
    else folded.value.delete(g.id);
  }
}
function menu(g:PropertyGroup){
  const items:MenuItem[]=[];
  if(g.id==='layout')items.push({id:'axes',label:t(axes.value?'ui.vectors':'ui.axes')});
  const node=n.value;
  if(node?.template&&!locked.value){
    for(const f of g.fields){
      const key=f.id.replace(/^(size|offset)\.[01]$/,'$1');
      if(!Object.hasOwn(node.declared,key)||items.some(i=>i.id==='reset:'+key))continue;
      if(g.id==='layout'&&u.marks.locked(node.id)&&f.disabled)continue;
      items.push({id:'reset:'+key,icon:'reset',label:t('ui.resetField')+' '+f.label.replace(/ [XY]$/,'')});
    }
  }
  return items;
}
function groupAction(_group:string,action:string){
  if(action==='axes')axes.value=!axes.value;
  else if(action.startsWith('reset:'))rel.reset(action.slice(6));
}
function locate(_group:string,id:string,action:string){
  if(id==='projectTexture'&&action==='locate'){
    const path=picker.value.exact(texture.value)?.path;
    if(path)emit('open',path);
  }
}
function namespace(event:Event){
  const input=event.target as HTMLInputElement;
  if(input.value!==p.editor.data?.body.namespace&&!u.apply({action:'namespace',name:input.value}))
    input.value=p.editor.data?.body.namespace??'';
}
function addParameter(){
  const key=parameter.value;
  if(!/^\$[\w.-]+(?:\|default)?$/.test(key))return;
  try{
    if(u.set({[key]:JSON.parse(argument.value)})){parameter.value='$';argument.value=''}
  }catch{u.notify(msg('ui.invalid'))}
}

function original(id:string){
  for(const group of base.value){
    const field=group.fields.find(f=>f.id===id);
    if(field)return field;
  }
}
function write(field:PropertyField){
  const node=n.value,first=original(field.id);
  if(!node||locked.value||!first||first.disabled||JSON.stringify(first.value)===JSON.stringify(field.value))return;
  if(field.id==='name')return u.apply({action:'rename',node:node.id,name:String(field.value).trim()});
  if(field.id==='projectTexture'&&field.value===null)
    return u.apply({action:'set',node:node.id,clear:true,valueJson:'{"texture":null}'});
  const values=propertyValues(u,node,field);
  if(values)u.set(values);
  else u.notify(msg('ui.invalid'));
}
function preview(field:PropertyField){
  if(!n.value||locked.value)return;
  // Keep the real node path stable until rename validation succeeds.
  if(field.id==='name'){u.previewName=String(field.value);return}
  const values=propertyValues(u,n.value,field);
  if(values)u.previewSet(values);
  else u.clearPreview();
}
// A pointer drag or a text session owns one transient change. Commit only
// when it ends. The model and its undo stack never see individual frames.
let pointer:number|undefined;
function cancel(){
  pointer=undefined;
  pending.value=undefined;
  u.clearPreview();
}
function finish(){
  const field=pending.value;
  cancel();
  if(field)write(field);
}
function update(_group:string,field:PropertyField){
  if(locked.value)return;
  if(field.kind==='text'||pointer!==undefined){
    pending.value=field;
    preview(field);
  }else{
    u.clearPreview();
    write(field);
  }
}
function press(event:PointerEvent){
  if(event.button!==0||!event.isPrimary||locked.value)return;
  const target=event.target as HTMLElement;
  if(!target.closest('[data-field]')||!target.closest('input[type=range],[role=slider],[data-scrub]'))return;
  if(pending.value)finish();
  pointer=event.pointerId;
}
function release(event:PointerEvent){
  if(pointer===event.pointerId)finish();
}
function commitInput(event:Event){
  if(pointer!==undefined||!(event.target instanceof HTMLInputElement))return;
  if(pending.value?.kind==='text')finish();
  else u.clearPreview();
}
// Lattice's number and HEX inputs retain partial values until commit. Read
// their input events for the canvas only, leaving the caret and IME alone.
function typing(event:Event){
  const input=event.target;
  if(!(input instanceof HTMLInputElement)||locked.value)return;
  const row=input.closest<HTMLElement>('[data-field]');
  if(!row)return;
  const field=original(row.dataset.field!);
  if(!field||field.disabled)return;
  if(field.kind==='color'&&input.type==='text'){
    let hex=input.value.trim().replace(/^#/,'');
    if(hex.length===3||hex.length===4)hex=hex.replace(/./g,'$&$&');
    if(/^[a-f\d]{6}([a-f\d]{2})?$/i.test(hex))preview({...field,value:'#'+hex+(hex.length===6?'ff':'')});
    else u.clearPreview();
    return;
  }
  if(input.type!=='number'||!['number','range','vector'].includes(field.kind))return;
  const value=input.valueAsNumber;
  if(!Number.isFinite(value)||input.validity.rangeUnderflow||input.validity.rangeOverflow)return u.clearPreview();
  if(field.kind==='vector'){
    const index=Array.from(row.querySelectorAll('input[type=number]')).indexOf(input);
    if(index<0||index>=field.value.length)return;
    const vector=field.value.slice() as typeof field.value;
    vector[index]=value;
    u.previewSet({[field.id]:vector});
  }else if(field.kind==='number'||field.kind==='range')preview({...field,value});
}
function key(event:KeyboardEvent){
  if(event.isComposing||event.keyCode===229)return;
  if(event.key==='Escape'){
    if(pending.value?.kind==='text')event.stopPropagation();
    cancel();
  }else if(event.key==='Enter'&&event.target instanceof HTMLInputElement&&event.target.type==='text'
    &&!event.target.closest('[role=dialog]'))event.target.blur();
}
watch([()=>u.state.id,()=>u.path],()=>{parameter.value='$';argument.value='';axes.value=false});
watch([()=>u.state.id,()=>u.revision,()=>u.path,locked],cancel,{flush:'sync'});
onBeforeUnmount(cancel);
</script>
<template>
  <div v-if="rel.show" ref="bindingPanel" tabindex="-1" data-ui-binding-panel @keydown.esc.stop="rel.show=false">
    <LPropertyInspector :model-value="rel.groups" :label="t('ui.binding')" :group-menu="rel.choices"
      @group-action="rel.choose" @change="rel.update"/>
    <LButton data-ui-apply-binding variant="primary" :disabled="!rel.edit" @click="rel.submit">{{ t('ui.apply') }}</LButton>
    <LButton data-ui-cancel-binding variant="subtle" @click="rel.show=false">{{ t('common.cancel') }}</LButton>
  </div>
  <div v-else data-ui-properties :data-ui-registered="!!u.registered" @input="typing" @change="commitInput" @focusout="commitInput"
       @pointerdown.capture="press" @pointerup="release" @pointercancel="cancel" @lostpointercapture="release" @keydown.capture="key">
    <template v-if="n" :key="n.id">
      <LPropertyInspector :registry="resourceRegistry" :label="t('ui.inspect')" :model-value="groups" :disabled="locked"
        :group-menu="menu" @group-action="groupAction" @update:model-value="collapse" @change="update" @action="locate"/>
      <LButton v-if="n.kind==='image'&&config" data-ui-material icon="link" variant="subtle" @click="$emit('open',config.path)">{{ t('ui.material') }}</LButton>
      <LButton v-else-if="n.kind==='image'&&texture.startsWith('textures/ui/')&&u.assets.textures.has(texture)&&!editor.subpack"
        data-ui-material icon="plus" :disabled="editor.locked" @click="$emit('create','uiTexture',texture.slice(12))">{{ t('ui.material') }}</LButton>
      <LPropertyGroup :label="t('ui.template')">
        <LPropertyRow :label="t('ui.inherit')">
          <LButton v-if="n.readOnly&&parentTemplate" variant="subtle" icon="arrowUpRight" data-ui-definition
            :disabled="!canLocate" @click="u.locateTemplate(parentTemplate)">{{ parentTemplate }}</LButton>
          <ResourceField v-else data-ui-template :label="t('ui.inherit')" :model-value="n.template??null" :provider="rel.templates"
            :disabled="locked" @update:model-value="rel.changeTemplate" @locate="u.locateTemplate"/>
        </LPropertyRow>
        <LPropertyRow v-if="!locked" :label="t('ui.newVar')">
          <LInput v-model="parameter" data-ui-parameter :label="t('ui.variable')"/>
          <LInput v-model="argument" data-ui-argument :label="t('ui.value')" :placeholder="t('ui.value')"/>
          <template #actions>
            <LButton data-ui-add-parameter icon="plus" icon-only :label="t('ui.newVar')" :disabled="Object.hasOwn(n.declared,parameter)||parameter.length<2||!argument" @click="addParameter"/>
          </template>
        </LPropertyRow>
      </LPropertyGroup>
      <LPropertyGroup :label="t('ui.bindings')">
        <LInput v-if="!rel.structured" disabled :model-value="String(rel.source)" :label="t('ui.bindings')"/>
        <LPropertyRow v-for="(row,i) of rel.rows" :key="i" :label="String(row.binding_type??'global')">
          <LButton variant="subtle" :data-ui-binding="i" :disabled="!rel.canEdit" :title="rel.summary(row)" @click="rel.open(i)">{{ rel.summary(row) }}</LButton>
          <template #actions v-if="rel.canEdit">
            <LMenu v-if="rel.rows.length>1" :label="t('ui.binding')"
              :items="[{id:'up',label:t('ui.up'),disabled:!i},{id:'down',label:t('ui.down'),disabled:i===rel.rows.length-1}]"
              @select="id=>rel.action(i,id==='up'?'up':'down')">
              <template #trigger="{toggle,opened}">
                <LButton icon="more" icon-only variant="subtle" :label="t('ui.binding')" :aria-expanded="opened" @click="toggle"/>
              </template>
            </LMenu>
            <LButton icon="trash" icon-only variant="subtle" :data-ui-remove-binding="i" :label="t('ui.clearBinding')" @click="rel.action(i,'remove')"/>
          </template>
        </LPropertyRow>
        <LButton v-if="rel.canEdit" data-ui-add-binding icon="plus" variant="subtle" :disabled="rel.rows.length>=128" @click="rel.open()">{{ t('ui.addBinding') }}</LButton>
        <LButton v-else-if="!locked&&rel.inherited&&rel.structured" data-ui-override-bindings icon="copy" variant="subtle" @click="rel.override">{{ t('ui.overrideBindings') }}</LButton>
        <LButton v-if="!locked&&n.template&&n.declared.bindings!==undefined" data-ui-reset-bindings icon="reset" variant="subtle" @click="rel.reset('bindings')">{{ t('ui.resetField') }}</LButton>
      </LPropertyGroup>
    </template>
    <LPropertyGroup :label="t('ui.pack')">
      <LPropertyRow :label="t('ui.namespace')">
        <LInput data-ui-namespace :label="t('ui.namespace')" :model-value="editor.data?.body.namespace??''" :disabled="editor.locked" @change="namespace"/>
      </LPropertyRow>
      <LButton v-if="u.globals" icon="link" variant="subtle" @click="u.open('uiVariables')">{{ t('ui.global') }}</LButton>
      <LButton v-else-if="!editor.subpack" icon="plus" variant="subtle" :disabled="editor.locked" data-ui-globals @click="$emit('create','uiVariables','')">{{ t('ui.global') }}</LButton>
    </LPropertyGroup>
  </div>
</template>
<style scoped>
[data-ui-binding]{display:block;max-width:100%;overflow:hidden;text-align:left;text-overflow:ellipsis;white-space:nowrap}
[data-ui-binding-panel]{padding-bottom:var(--l-gap)}
</style>
