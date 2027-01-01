<script setup lang="ts">
import {computed,nextTick,ref} from 'vue';
import {LButton,LMenu,type IconName,type MenuItem,type TreeRenameOptions} from 'lattice-ui';
import {failure,t} from '../../../electron/i18n';
import {uiTypes} from '../../../electron/platforms/bedrock/native/uiEdit';
import {shortcutFor} from '../../settings/commands';
import SceneTree from '../design2d/SceneTree.vue';
import {reportRenameFailure,treeCommandEvent} from '../treeCommands';
import type {UIEditor} from './uiEditor';

const props=defineProps<{ui:UIEditor;locked:boolean}>();
const emit=defineEmits<{save:[]}>();
const u=props.ui;
const scene=ref<InstanceType<typeof SceneTree>>();
const widget=computed(()=>scene.value?.widget);
let renameRevision:number|undefined;
const rename:TreeRenameOptions={
  trigger:'double-click',
  canRename:node=>!props.locked&&u.scene.nodes.has(node.id)&&!u.scene.nodes.get(node.id)?.readOnly,
  edit:node=>({value:node.label,label:t('ui.name')}),
  save({node,value,signal}){
    if(signal.aborted)return;
    if(renameRevision===undefined)throw failure('documents.changed');
    return u.rename(node.id,value,renameRevision);
  },
};
function releaseRevision(){renameRevision=undefined}
const renameFailed=reportRenameFailure(widget,u.notify,releaseRevision);
const menu=ref<InstanceType<typeof LMenu>>();
const keys=['panelType','stackType','imageType','labelType','buttonType','inputType','screenType','gridType','scrollType'] as const;
const icons:Record<string,IconName>={panel:'panel',image:'colorRectangle',label:'text',button:'button',grid:'list'};
const context=ref({id:'',revision:0,insert:false});
const target=computed(()=>u.scene.nodes.get(context.value.id));
const siblings=computed(()=>u.scene.nodes.get(target.value?.parent??'')?.children??[]);
const at=computed(()=>siblings.value.findIndex(n=>n.id===context.value.id));
const stale=computed(()=>context.value.revision!==u.revision||!!context.value.id&&context.value.id!==u.state.id);
const locked=computed(()=>props.locked||stale.value||!!target.value?.readOnly);
function types(root:boolean):MenuItem[]{
  const prefix=root?'root:':'add:';
  const items:MenuItem[]=uiTypes.map((type,i)=>({id:prefix+type,label:t(`ui.${keys[i]}`),icon:icons[type]??'layers'}));
  const templates=u.templates.filter(name=>root||name!==u.sceneNamespace+'.'+u.root?.name);
  if(templates.length)items.push({id:prefix+'templates',label:t('ui.templates'),icon:'layers',
    children:templates.map(name=>({id:prefix+'@'+name,label:name}))});
  return items;
}
const actions=computed<MenuItem[]>(()=>{
  const n=target.value;
  const items:MenuItem[]=[];
  const root=!n||!n.container&&!n.parent;
  if(context.value.insert)return types(root);
  if(n&&!root)items.push({id:'new',label:t(n.container?'ui.child':'ui.sibling'),icon:'plus',shortcut:'Insert',
    children:types(false),disabled:locked.value});
  if(!n||!n.parent)items.push({id:'new-root',label:t('ui.addRoot'),icon:'panel',children:types(true),
    shortcut:root?'Insert':undefined,disabled:props.locked||stale.value});
  if(n){
    items.push({id:'edit-group',separator:true,label:''},
      {id:'rename',label:t('library.rename'),icon:'text',shortcut:'F2',disabled:locked.value},
      {id:'duplicate',label:t('ui.duplicate'),icon:'copy',shortcut:'Ctrl+D',disabled:locked.value});
    if(n.parent)items.push(
      {id:'up',label:t('ui.up'),shortcut:'Ctrl+↑',disabled:locked.value||u.marks.locked(n.id)||at.value<1||siblings.value[at.value-1]?.readOnly},
      {id:'down',label:t('ui.down'),shortcut:'Ctrl+↓',disabled:locked.value||u.marks.locked(n.id)||at.value+1>=siblings.value.length||siblings.value[at.value+1]?.readOnly});
    items.push({id:'remove',label:t('ui.remove'),icon:'trash',shortcut:'Delete',disabled:locked.value});
  }
  items.push({id:'history-group',separator:true,label:''},
    {id:'undo',label:t('commands.undo'),shortcut:shortcutFor('undo'),disabled:!u.canUndo},
    {id:'redo',label:t('commands.redo'),shortcut:shortcutFor('redo'),disabled:!u.canRedo},
    {id:'save',label:t('commands.saveFile'),icon:'save',shortcut:shortcutFor('saveFile'),disabled:props.locked||!u.dirty});
  return items;
});
function open(event:MouseEvent,id='',insert=false){
  event.preventDefault();
  if(id)u.select(id);
  context.value={id,revision:u.revision,insert};
  menu.value?.openAt(event,widget.value?.$el);
}
async function renameSelection(){
  const n=u.selected,rev=u.revision;
  if(!n||props.locked||n.readOnly)return;
  await nextTick();
  if(u.revision!==rev||u.state.id!==n.id||!widget.value)return;
  const tree=widget.value;
  if(await tree.reveal(n.id)&&u.revision===rev&&u.state.id===n.id)await tree.startRename(n.id);
}
defineExpose({renameSelection,commitRename:()=>renameRevision===undefined?undefined:widget.value?.commitRename()});
function choose(action:string){
  const rev=context.value.revision;
  if(action==='undo'||action==='redo')return void u[action]();
  if(action==='save')return emit('save');
  if(props.locked||stale.value)return;
  if(action.startsWith('root:'))return u.add(action.slice(5),true,rev);
  if(locked.value||!target.value)return;
  if(action.startsWith('add:'))return u.add(action.slice(4),false,rev);
  if(action==='rename')void renameSelection();
  else if(action==='duplicate'||action==='remove')u.command(action);
  else if(action==='up'||action==='down')u.reorder(action==='up'?-1:1);
}
function key(event:KeyboardEvent){
  if(!treeCommandEvent(event)||event.shiftKey||props.locked)return;
  const area=event.currentTarget as HTMLElement;
  const row=area.querySelector<HTMLElement>('[data-focused="true"][data-layer]:not([inert])');
  const id=row?.dataset.layer??'';
  if(id!==u.state.id&&u.state.id)return;
  const ctrl=event.ctrlKey||event.metaKey;
  const action=ctrl?({d:'duplicate',arrowup:'up',arrowdown:'down'} as Record<string,string>)[event.key.toLowerCase()]:
    ({Delete:'remove',Insert:'new'} as Record<string,string>)[event.key];
  if(!action)return;
  event.preventDefault();event.stopPropagation();
  if(event.repeat||u.selected?.readOnly)return;
  if(action==='new'){
    const rect=(row??area).getBoundingClientRect();
    open(new MouseEvent('contextmenu',{clientX:rect.left+18,clientY:row?rect.bottom:rect.top+10}),id,true);
    return;
  }
  context.value={id,revision:u.revision,insert:false};
  if(actions.value.some(item=>item.id===action&&!item.disabled))choose(action);
}
</script>
<template>
  <section class="ui-tree" data-native-controls>
    <LMenu ref="menu" class="tree-menu" :label="t('ui.scene')" :items="actions" @select="choose">
      <template #trigger>
        <SceneTree ref="scene" :roots="u.scene.roots" :label="t('ui.scene')" :icon="n=>icons[n.kind]??'layers'"
          :selected="u.state.id" :locked="props.locked" :is-locked="u.marks.locked" :rename="rename" aria-haspopup="menu"
          @rename-start="renameRevision=u.revision" @rename-error="renameFailed"
          @rename-success="releaseRevision" @rename-cancel="releaseRevision"
          @keydown.capture="key" @context="open" @select="u.select"
          @move="(node,parent,index)=>u.apply({action:'move',node,parent,index})">
          <template #label="{node}">
            <span>{{ u.state.id===node.id?u.previewName??node.label:node.label }}</span>
          </template>
          <template #actions="{node}">
            <LButton v-if="!node.readOnly" class="l-button--icon mark" variant="subtle" data-ui-action="lock"
              :label="t(u.marks.locked(node.id)?'ui.unlock':'ui.lock')" :title="t(u.marks.locked(node.id)?'ui.unlock':'ui.lock')"
              :aria-pressed="u.marks.locked(node.id)" @mousedown.prevent @click="u.marks.toggle(node.id,'lock')">
              <svg viewBox="0 0 18 18" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" aria-hidden="true">
                <rect x="3.5" y="7.5" width="11" height="9" rx="1.4"/><path :d="u.marks.locked(node.id)?'M5.5 7.5V5a3.5 3.5 0 1 1 7 0v2.5':'M5.5 7.5V5a3.5 3.5 0 1 1 7 0'"/><path d="M9 11v2.5"/>
              </svg>
            </LButton>
            <LButton v-if="!node.readOnly&&(node.container||node.children.length)" class="mark" variant="subtle"
              icon-only icon="link" data-ui-action="group" :aria-pressed="u.marks.grouped(node.id)"
              :label="t(u.marks.grouped(node.id)?'ui.ungroup':'ui.group')" @mousedown.prevent @click="u.marks.toggle(node.id,'group')"/>
            <LButton variant="subtle" icon-only :icon="node.visible?'eye':'eyeOff'" data-ui-action="visible" :aria-pressed="node.visible"
              :label="t(node.visible?'ui.hide':'ui.visible')" :disabled="!u.canToggleVisibility(node.id)" @mousedown.prevent @click="u.toggleVisibility(node.id)"/>
          </template>
        </SceneTree>
      </template>
    </LMenu>
  </section>
</template>
<style scoped>
.ui-tree{height:100%;min-height:0;display:flex;flex-direction:column;--l-control-h:26px}
.ui-tree .tree-menu{display:flex;flex:1;min-height:0;flex-direction:column}
.tree-menu :deep(.l-menu-list){max-height:min(440px,calc(100dvh - 12px));overflow-y:auto;overscroll-behavior:contain}
.tree-menu :deep(.l-tree){margin:4px 5px;--l-tree-indent:14px;background:transparent}
.tree-menu :deep(.l-tree-row){border-radius:3px}
.tree-menu :deep(.l-tree-trailing){display:flex;align-items:center;--l-control-h:22px}
.mark[aria-pressed=true]{color:var(--l-accent)}
.tree-menu :deep(.l-tree-row:not(:hover):not(:focus-within):not([aria-selected=true]) .mark[aria-pressed=false]){opacity:0}
.ui-tree [data-ui-action=visible][aria-pressed=true]:not(:hover){background:transparent;box-shadow:none;border-color:transparent;color:var(--l-text-2)}
[data-ui-action=visible][aria-pressed=false]{opacity:.54}
</style>
