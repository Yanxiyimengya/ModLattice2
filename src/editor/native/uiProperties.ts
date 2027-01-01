import { isFiniteNumber } from '../../../electron/serialization/values';
import type {PropertyField,PropertyGroup} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {anchors} from '../../../electron/platforms/bedrock/native/uiEdit';
import {logicalTexture} from '../../../electron/platforms/bedrock/native/uiData';
import type {UILayer} from '../../../electron/platforms/bedrock/native/uiScene';
import {nativeColor,rgba} from '../bedrockColor';
import type {nativePicker} from './resources';
import type {UIEditor} from './uiEditor';

function raw(n:UILayer,key:string){
  if(n.boundFields.includes(key)&&n.attributes[key]!==undefined)return n.attributes[key];
  return n.declared[key]??n.inherited?.[key]??
    (key.startsWith('$')?n.inherited?.[key+'|default']:undefined)??n.attributes[key];
}
const white=[1,1,1];
const options=(values:string[],labels:string[])=>values.map((value,i)=>({value,label:labels[i]}));

function pair(u:UIEditor,n:UILayer,key:string){
  const v=raw(n,key);
  if(v!==undefined)return v;
  if(key==='size')return [n.width,n.height];
  if(key==='uv_size'){
    const sprite=u.images.get(n.artwork?.key??'');
    return [sprite?.width??32,sprite?.height??32];
  }
  return key==='grid_dimensions'?[1,1]:[0,0];
}

// Keep bindings as bindings. A resolved value is not necessarily a literal
// that can be written back to this definition.
export function controlGroups(u:UIEditor,n:UILayer,axes:boolean,picker?:ReturnType<typeof nativePicker>):PropertyGroup[]{
  const fields:PropertyField[]=[{id:'name',kind:'text',label:t('ui.name'),value:n.name}];
  const layout:PropertyField[]=[];
  function bound(id:string,label:string,v:unknown):PropertyField{
    return {id,label,kind:'text',disabled:true,value:typeof v==='string'?v:JSON.stringify(v)};
  }
  function toggle(id:string,label:string,fallback=false):PropertyField{
    const v=raw(n,id)??fallback;
    return typeof v==='boolean'?{id,label,kind:'boolean',value:v}:bound(id,label,v);
  }
  function number(id:string,label:string,fallback:number,min:number,max:number,step=1):PropertyField{
    const value=raw(n,id)??fallback;
    return isFiniteNumber(value)?{id,label,kind:id==='alpha'?'range':'number',value,min,max,step,
      modifiers:step!==1,precision:step===1?0:2}:bound(id,label,value);
  }
  function choice(id:string,label:string,fallback:string,values:string[],labels:string[]):PropertyField{
    const value=raw(n,id)??fallback;
    return typeof value==='string'&&values.includes(value)?{id,label,kind:'enum',value,options:options(values,labels)}:bound(id,label,value);
  }
  function tint(id:string,label:string,value:unknown):PropertyField{
    const hex=Array.isArray(value)&&rgba(value);
    return hex?{id,label,kind:'color',value:hex,alpha:true}:bound(id,label,value);
  }
  function vector(id:string,label:string,allowExpressions=false):PropertyField[]{
    const v=pair(u,n,id);
    if(!Array.isArray(v)||v.length!==2)return [bound(id,label,v)];
    if(v.every(Number.isFinite)&&!(allowExpressions&&axes))return [{id,label,kind:'vector',value:[v[0],v[1]],
      min:id==='grid_dimensions'?1:id==='size'||id==='uv_size'?0:-65536,max:id==='grid_dimensions'?128:65536,
      step:1,modifiers:id!=='grid_dimensions'}];
    if(!allowExpressions)return [bound(id,label,v)];
    return v.map((x,i)=>({id:id+'.'+i,label:label+' '+(i?'Y':'X'),kind:'text',value:String(x)}));
  }
  if(n.kind==='label'||n.attributes.text!==undefined){
    fields.push({id:'text',kind:'text',label:t('ui.text'),value:String(raw(n,'text')??'')},
      tint('color',t('ui.color'),raw(n,'color')??white),
      number('font_scale_factor',t('ui.font'),1,.1,64,.1),
      choice('text_alignment',t('ui.align'),'center',['left','center','right'],[t('ui.left'),t('ui.middle'),t('ui.right')]),
      toggle('shadow',t('ui.shadow')));
  }
  if(n.kind==='image'){
    const path=String(raw(n,'texture')??'');
    if(picker?.count)fields.push({id:'projectTexture',label:t('ui.textures'),kind:'resource',
      provider:picker.provider,value:picker.exact(path)?.id??null,disabled:/^[$#(]/.test(path)});
    fields.push({id:'texture',label:t('ui.texture'),kind:'text',value:path},
      ...vector('uv',t('ui.origin')),...vector('uv_size',t('ui.crop')),
      toggle('bilinear',t('ui.filter')),toggle('tiled',t('ui.tiled'),!!u.images.get(n.artwork?.key??'')?.tiled));
    if(n.attributes.text===undefined)fields.push(tint('color',t('ui.tint'),raw(n,'color')??white));
  }
  if(n.kind==='stack_panel')fields.push(choice('orientation',t('ui.orientation'),'vertical',
    ['vertical','horizontal'],[t('ui.vertical'),t('ui.horizontal')]));
  if(n.kind==='grid')fields.push(...vector('grid_dimensions',t('ui.gridSize')));
  if(n.kind==='button'||n.attributes.enabled!==undefined)fields.push(toggle('enabled',t('ui.enabled'),true));
  fields.push(toggle('visible',t('ui.visible'),true));
  if(n.container||n.attributes.clips_children!==undefined)fields.push(toggle('clips_children',t('ui.clip'),n.clip));
  const points=t('ui.positions').split('|');
  layout.push(...vector('size',t('ui.size'),true),...vector('offset',t('ui.offset'),true),
    choice('anchor_from',t('ui.from'),'center',anchors,points),choice('anchor_to',t('ui.to'),'center',anchors,points),
    number('layer',t('ui.layer'),0,-65536,65536),number('alpha',t('ui.alpha'),1,0,1,.01));
  if(n.container)layout.push(toggle('propagate_alpha',t('ui.propagate')));
  for(const field of [...fields,...layout]){
    const key=field.id==='projectTexture'?'texture':field.id.split('.')[0];
    if(n.boundFields.includes(key)||u.marks.locked(n.id)&&['size','offset','anchor_from','anchor_to','layer'].includes(key))
      field.disabled=true;
  }
  const groups:PropertyGroup[]=[{id:'control',label:t('ui.inspect')+' ('+n.kind+')',fields},
    {id:'layout',label:t('ui.layout'),fields:layout}];
  const params:PropertyField[]=[];
  const parameters=new Set(Object.keys(n.declared).filter(k=>k.startsWith('$')));
  for(const key of Object.keys(n.inherited??{}))if(key.startsWith('$')){
    const id=key.replace(/\|default$/,'');
    if(!parameters.has(id+'|default'))parameters.add(id);
  }
  for(const id of parameters){
    const value=raw(n,id);
    const label=id;
    if(typeof value==='boolean')params.push({id,label,kind:'boolean',value});
    else if(typeof value==='number')params.push({id,label,kind:'number',value,min:-1e7,max:1e7,modifiers:true});
    else if(typeof value==='string')params.push({id,label,kind:'text',value});
    else if(/color|colour|tint/i.test(id)&&Array.isArray(value)&&rgba(value))params.push(tint(id,label,value));
    else if(Array.isArray(value)&&value.length===2&&value.every(Number.isFinite))params.push(...vector(id,label));
    else if(Array.isArray(value)&&value.length===3&&value.every(Number.isFinite))
      params.push({id,label,kind:'vector',value:[value[0],value[1],value[2]],modifiers:true});
    else params.push({id,label,kind:'text',value:JSON.stringify(value)});
  }
  if(params.length)groups.push({id:'arguments',label:t('ui.arguments'),fields:params});
  return groups;
}

// Translate Lattice values back to native fields without altering untouched
// channels, types, or the other axis of a mixed pixel/percentage vector.
export function propertyValues(u:UIEditor,n:UILayer,field:PropertyField):Record<string,unknown>|undefined{
  const {id,value}=field;
  const axis=/^(size|offset)\.([01])$/.exec(id);
  if(axis){
    const text=String(value).trim();
    if(!text)return;
    const current=pair(u,n,axis[1]);
    if(!Array.isArray(current))return;
    const v=[...current];
    v[Number(axis[2])]=/^-?(?:\d+\.?\d*|\.\d+)$/.test(text)?Number(text):text;
    return {[axis[1]]:v};
  }
  if(field.kind==='color'){
    const before=raw(n,id)??white;
    if(typeof before==='string'||Array.isArray(before)&&before.every(isFiniteNumber))return {[id]:nativeColor(field.value,before)};
    return;
  }
  if(id==='projectTexture')return value?{texture:logicalTexture(String(value))}:undefined;
  if(id.startsWith('$')&&field.kind==='text'&&typeof raw(n,id)!=='string'){
    try{return {[id]:JSON.parse(field.value)}}catch{return}
  }
  return {[id]:value};
}
