import {makeProvider} from '../resources/selection';
import {computed,reactive,ref,watch,type Ref} from 'vue';
import type {MenuItem,PropertyField,PropertyGroup} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {bindingConditions,bindingFields,bindingTypes,validateBinding,type UIEdit} from '../../../electron/platforms/bedrock/native/uiEdit';
import type {UIEditor} from './uiEditor';

type Row=Record<string,unknown>;
const isRow=(v:unknown):v is Row=>!!v&&typeof v==='object'&&!Array.isArray(v);
const item=(id:string)=>({id,name:id,type:'uiControl',icon:'layers' as const});

export function useUIRelations(u:UIEditor,locked:Ref<boolean>){
  const node=computed(()=>u.selected);
  const templates=computed(()=>{
    const self=u.sceneNamespace+'.'+u.root?.name;
    const ids=new Set(u.templates);
    for(const [id,definition] of u.library.definitions)if(!definition.data.anim_type)ids.add(id);
    ids.delete(self);
    for(const id of ids)if(!/^[a-zA-Z_][\w-]*\.[\w.-]+$/.test(id)||id.length>255)ids.delete(id);
    return makeProvider([...ids].map(id=>({...item(id),kind:'uiControl',
      origin:u.library.definitions.has(id)?'project' as const:'vanilla' as const})));
  });
  function changeTemplate(id:string|null){
    const n=node.value;
    if(!n||locked.value||id===n.template)return;
    u.apply({action:'template',node:n.id,...(id?{template:id}:{clear:true,kind:n.kind})});
  }
  function reset(name:string){
    if(!locked.value&&node.value)u.apply({action:'reset',node:node.value.id,name});
  }
  const source=computed(()=>node.value?.declared.bindings??node.value?.inherited?.bindings??[]);
  const inherited=computed(()=>node.value?.declared.bindings===undefined&&node.value?.inherited?.bindings!==undefined);
  const validated=computed(()=>Array.isArray(source.value)&&source.value.length<=128&&source.value.every(isRow)?source.value:undefined);
  const structured=computed(()=>validated.value!==undefined);
  const rows=computed<Row[]>(()=>validated.value??[]);
  const canEdit=computed(()=>!locked.value&&structured.value&&(!inherited.value||!rows.value.length));
  function override(){
    if(!locked.value&&inherited.value&&structured.value&&rows.value.length)
      u.apply({action:'binding',node:u.state.id,name:'override',valueJson:JSON.stringify(rows.value)});
  }
  function action(index:number,name:'up'|'down'|'remove'){
    if(canEdit.value)u.apply({action:'binding',node:u.state.id,index,...(name==='remove'?{clear:true}:{name})});
  }
  const show=ref(false),at=ref<number>(),draft=ref<Row>({});
  function open(index?:number){
    if(!canEdit.value)return;
    at.value=index;
    draft.value=index===undefined?{binding_type:'global'}:{...rows.value[index]};
    show.value=true;
  }
  const choices=computed<MenuItem[]>(()=>{
    const fields:MenuItem[]=[];
    const d=draft.value;
    if(d.binding_type==='view'){
      const controls=new Set<string>();
      for(const n of u.scene.nodes.values()){
        if(n.id===node.value?.id||n.id!==u.root?.id&&!n.id.startsWith((u.root?.id??'')+'/'))continue;
        const branch=node.value?.parent||node.value?.id;
        if(d.resolve_sibling_scope&&n.id!==branch&&!n.id.startsWith(branch+'/'))continue;
        controls.add(n.name);
        if(controls.size===100)break;
      }
      if(controls.size)fields.push({id:'control',label:t('ui.sourceControl'),icon:'layers',
        children:[...controls].sort().map(label=>({id:'source_control_name:'+label,label}))});
    }
    const targets=['#text','#visible','#enabled','#alpha','#color','#texture','#size','#offset','#uv','#uv_size',
      '#clip_ratio','#grid_dimensions','#collection_length','#toggle_state'];
    if(d.binding_type==='view')fields.push({id:'property',label:t('ui.sourceProperty'),
      children:targets.map(label=>({id:'source_property_name:'+label,label}))});
    const target=d.binding_type==='view'?'target_property_name':'binding_name_override';
    if(d.binding_type!=='collection_details')fields.push({id:'target',label:t('ui.bindingTarget'),
      children:targets.map(label=>({id:target+':'+label,label}))});
    return fields;
  });
  function choose(_group:string,id:string){
    const i=id.indexOf(':');
    draft.value[id.slice(0,i)]=id.slice(i+1);
  }
  function update(_group:string,field:PropertyField){
    const k=field.id;
    if(k==='binding_type'){
      const view=field.value==='view',old=draft.value;
      const target=old.binding_name_override??old.target_property_name;
      const key=old.binding_name??old.source_property_name;
      for(const name of bindingFields)if(!['binding_condition','ignored'].includes(name))delete old[name];
      if(key&&field.value!=='collection_details')old[view?'source_property_name':'binding_name']=key;
      if(target&&field.value!=='collection_details')old[view?'target_property_name':'binding_name_override']=target;
    }
    if(field.value==='')delete draft.value[k];
    else if(k==='binding_collection_index'&&/^\d+$/.test(String(field.value)))draft.value[k]=Number(field.value);
    else draft.value[k]=field.value;
  }
  const groups=computed<PropertyGroup[]>(()=>{
    const d=draft.value;
    const fields:PropertyField[]=[];
    const text=(id:string,label:string)=>fields.push({id,label,kind:'text',value:String(d[id]??'')});
    function flag(id:string,label:string){
      if(d[id]!==undefined&&typeof d[id]!=='boolean')text(id,label);
      else fields.push({id,label,kind:'boolean',value:d[id]===true});
    }
    function choice(id:string,label:string,values:readonly string[],labels:string){
      const value=String(d[id]??values[0]);
      if(!values.includes(value))return text(id,label);
      fields.push({id,label,kind:'enum',value,options:values.map((value,i)=>({value,label:labels.split('|')[i]}))});
    }
    choice('binding_type',t('ui.bindingType'),bindingTypes,t('ui.bindingTypes'));
    const type=d.binding_type??'global';
    if(type==='view'){
      text('source_control_name',t('ui.sourceControl'));
      text('source_property_name',t('ui.sourceProperty'));
      text('target_property_name',t('ui.bindingTarget'));
      flag('resolve_sibling_scope',t('ui.siblingScope'));
    }else{
      if(type==='collection'||type==='collection_details'||d.binding_collection_name!==undefined){
        text('binding_collection_name',t('ui.collectionName'));
        text('binding_collection_index',t('ui.collectionIndex'));
      }
      if(type!=='collection_details'||d.binding_name!==undefined){
        text('binding_name',t('ui.bindingName'));
        text('binding_name_override',t('ui.bindingTarget'));
      }
    }
    choice('binding_condition',t('ui.condition'),bindingConditions,t('ui.bindingConditions'));
    flag('ignored',t('ui.ignored'));
    return [{id:'binding',label:t(at.value===undefined?'ui.addBinding':'ui.editBinding'),fields}];
  });
  const edit=computed<UIEdit|undefined>(()=>{
    if(!show.value||!canEdit.value||!validateBinding(draft.value))return;
    const current=at.value===undefined?undefined:rows.value[at.value];
    const patch:Row={};
    for(const k of bindingFields)if(current?.[k]!==draft.value[k])patch[k]=draft.value[k]??null;
    if(!Object.keys(patch).length)return;
    return {action:'binding',node:u.state.id,index:at.value,valueJson:JSON.stringify(patch)};
  });
  watch(edit,op=>{
    if(op)u.previewBinding(op);
    else u.clearPreview();
  });
  watch([()=>u.state.id,()=>u.path,()=>u.revision,locked],()=>{show.value=false},{flush:'sync'});
  function submit(){
    if(edit.value&&u.apply(edit.value))show.value=false;
  }
  function summary(row:Row){
    const source=row.source_property_name??row.binding_name??row.binding_collection_name??row.binding_type;
    const target=row.target_property_name??row.binding_name_override;
    return String(source??'')+(target?' → '+target:'');
  }
  return reactive({templates,changeTemplate,reset,source,structured,rows,inherited,canEdit,action,override,summary,
    show,at,groups,open,update,edit,submit,choices,choose});
}
