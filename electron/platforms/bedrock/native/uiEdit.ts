import { array, read as readField, text as stringField } from '../../../serialization/values';
import {applyEdits,findNodeAtLocation,modify,parseTree,type Node} from 'jsonc-parser';
import {documentJson,strictJson} from '../bedrock';
import {failure} from '../../../i18n';
import {obj,word} from './check';
import type {NativeKind} from './registry';

export const uiKinds=['uiScreen','uiTexture','uiDefs','uiVariables'] as const;
export type UIKind=typeof uiKinds[number];
export const isUI=(k?:string):k is UIKind=>uiKinds.some(v=>k===v);
export const uiTypes=['panel','stack_panel','image','label','button','input_panel','screen','grid','scroll_view'] as const;
export const anchors=['top_left','top_middle','top_right','left_middle','center','right_middle','bottom_left','bottom_middle','bottom_right'];
export const uiActions=['add','set','rename','duplicate','move','remove','binding','template','reset','register','unregister','variable','slice','namespace'] as const;
export const bindingTypes=['global','collection','collection_details','view'] as const;
export const bindingConditions=['always','once','visible','always_when_visible','visibility_changed','none'] as const;
export const bindingFields=['binding_type','binding_name','binding_name_override','binding_collection_name',
  'binding_collection_index','source_control_name','source_property_name','target_property_name',
  'binding_condition','resolve_sibling_scope','ignored'] as const;
export interface UIEdit {
  action:typeof uiActions[number];
  node?:string;
  parent?:string;
  index?:number;
  kind?:string;
  template?:string;
  name?:string;
  valueJson?:string;
  clear?:boolean;
}
type Field=(string|number)[];
export const pointer=(keys:Field)=>keys.map(k=>'/'+String(k).replaceAll('~','~0').replaceAll('/','~1')).join('');
function requireUI(ok:unknown):asserts ok {if(!ok)throw failure('ui.invalid')}
const safe=(key:string)=>word(key)&&!['__proto__','constructor','prototype'].includes(key)&&!/[\x00-\x1f]/.test(key);
const parts=(id:string)=>id.slice(1).split('/').map(k=>k.replaceAll('~1','/').replaceAll('~0','~'));
const bare=(k:string)=>k.split('@')[0];
export function validateBinding(row:Record<string,unknown>){
  const type=row.binding_type??'global';
  if(typeof type!=='string'||(!bindingTypes.some(k=>k===type)&&!type.startsWith('$')))return false;
  for(const k of bindingFields){
    const v=row[k];
    if(v===undefined)continue;
    if(k==='ignored'||k==='resolve_sibling_scope'){
      if(typeof v!=='boolean'&&!(word(v)&&/^[$#(]/.test(v)))return false;
    }else if(k==='binding_collection_index'){
      if(!(typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<=1e7)&&!(word(v)&&/^[$#(]/.test(v)))return false;
    }else if(!word(v)||v.length>2048||/[\x00-\x1f]/.test(v))return false;
  }
  if(type.startsWith('$'))return word(row.binding_name)||word(row.source_property_name)||word(row.binding_collection_name);
  if(type==='view')return word(row.source_property_name)&&word(row.target_property_name)&&/^[#$]/.test(row.target_property_name);
  if(type==='collection'||type==='collection_details'){
    if(!word(row.binding_collection_name))return false;
    if(type==='collection_details')return true;
  }
  return word(row.binding_name)&&(!row.binding_name_override||/^[#$]/.test(String(row.binding_name_override)));
}
const identifier=(k:string)=>safe(k)&&/^[a-zA-Z_][\w.-]{0,95}$/.test(k)&&k!=='namespace';
export function uiPath(id:string):Field{
  requireUI(word(id)&&id.startsWith('/')&&id.length<=2048&&!/~(?![01])/.test(id));
  const keys=parts(id);
  requireUI(keys.length%3===1&&keys.length<=121);
  return keys.map((k,i)=>{
    if(i%3===2){requireUI(/^(0|[1-9]\d{0,5})$/.test(k));return Number(k)}
    requireUI(i%3===1?k==='controls':safe(k)&&!k.startsWith('$')&&k!=='namespace');
    return k;
  });
}
function lookup(root:unknown,keys:Field){
  for(const key of keys){
    requireUI(root!==null && typeof root==='object' && (typeof key==='number'?Array.isArray(root):obj(root))&&Object.hasOwn(root,key));
    root=readField(root,key);
  }
  return root;
}
function validateValue(value:unknown,depth=0){
  requireUI(depth<=24);
  if(typeof value==='number')requireUI(Number.isFinite(value)&&Math.abs(value)<=1e7);
  if(value&&typeof value==='object')for(const [k,v] of Object.entries(value)){
    requireUI(safe(k));validateValue(v,depth+1);
  }
}
const vector=(v:unknown)=>Array.isArray(v)&&v.length===2&&v.every(x=>Number.isFinite(x)||word(x));
function attributes(data:unknown){
  requireUI(obj(data)&&Object.keys(data).length);
  for(const [k,v]of Object.entries(data)){
    if(k.startsWith('$'))requireUI(k.length>1);
    else if(k==='size'||k==='offset'||k==='uv'||k==='uv_size')requireUI(vector(v));
    else if(k==='anchor_from'||k==='anchor_to')requireUI(typeof v==='string'&&anchors.includes(v));
    else if(k==='orientation')requireUI(v==='vertical'||v==='horizontal');
    else if(k==='text')requireUI(typeof v==='string');
    else if(k==='texture')requireUI(word(v)&&(/^textures\/[^\\:\x00-\x1f]+$/.test(v)||/^[$#][\w.-]+$/.test(v))&&!v.split('/').includes('..'));
    else if(['visible','enabled','clips_children','tiled','bilinear','shadow','propagate_alpha'].includes(k))requireUI(typeof v==='boolean');
    else if(k==='grid_dimensions')requireUI(Array.isArray(v)&&v.length===2&&v.every(x=>Number.isInteger(x)&&x>0&&x<=128));
    else if(k==='layer')requireUI(Number.isInteger(v));
    else if(k==='alpha')requireUI(typeof v==='number'&&v>=0&&v<=1);
    else if(k==='font_scale_factor')requireUI(typeof v==='number'&&v>0&&v<=64);
    else if(k==='color')requireUI(Array.isArray(v)&&[3,4].includes(v.length)&&v.every(x=>Number.isFinite(x)&&x>=0&&x<=1));
    else if(k==='text_alignment')requireUI(v==='left'||v==='right'||v==='center');
    else requireUI(false);
  }
}
// A transient edit reuses the write validator. Copy only ancestors along the
// edited path so inherited instances and relative layout see the same values.
export function previewUISet(doc:unknown,id:string,values:Record<string,unknown>){
  const keys=uiPath(id);
  const node=lookup(doc,keys);
  requireUI(obj(node));
  validateValue(values);
  attributes(values);
  requireUI(obj(doc));
  const next={...doc};
  let copy:object=next;
  for(const key of keys){
    const child:unknown=Reflect.get(copy,key);
    requireUI(Array.isArray(child)||obj(child));
    const clone=Array.isArray(child)?child.slice():{...child};
    Reflect.set(copy,key,clone);
    copy=clone;
  }
  Object.assign(copy,values);
  return next;
}
const sizeByKind:Record<string,[number,number]>={
  panel:[144,86],stack_panel:[140,90],image:[32,32],label:[96,18],button:[96,24],input_panel:[112,50],
  screen:[320,180],grid:[120,80],scroll_view:[132,96]
};
export function isDefinition(key:string,value:unknown):value is Record<string,unknown>{return safe(key)&&key!=='namespace'&&!key.startsWith('$')&&obj(value)}
// Reject a local reference that would expand its owner again. Templates in
// other files can also be cyclic, so the renderer has its own depth guard.
function checkTemplate(doc:unknown,ref:string,root:string){
  requireUI(obj(doc) && word(doc.namespace));
  const namespace=doc.namespace;
  requireUI(/^[a-zA-Z_][\w-]*\.[\w.-]+$/.test(ref)&&ref.length<=255);
  const seen=new Set<string>();
  const entries=new Map(Object.keys(doc).filter(k=>isDefinition(k,readField(doc,k))).map(k=>[bare(k),k]));
  function visit(name:string){
    const id=name.includes('.')?name:readField(doc,'namespace')+'.'+name;
    if(!id.startsWith(readField(doc,'namespace')+'.')||seen.has(id))return;
    requireUI(seen.size<128);
    seen.add(id);
    const key=entries.get(id.slice(namespace.length+1));
    requireUI(key&&bare(key)!==bare(root)&&!readField(doc,key,'anim_type'));
    function walk(k:string,v:unknown){
      const parent=k.split('@')[1];
      if(parent)visit(parent);
      for(const row of array(readField(v,'controls')))if(obj(row))
        for(const [child,data] of Object.entries(row))walk(child,data);
    }
    walk(key,readField(doc,key));
  }
  visit(ref);
}
// One validated operation produces one replacement. No writes, UI state or renderer dependencies.
export function editUI(kind:NativeKind,path:string,text:string,op:UIEdit){
  requireUI(isUI(kind)&&obj(op)&&uiActions.includes(op.action));
  const doc=documentJson(path,text);
  requireUI(obj(doc));
  const bom=text.startsWith('\ufeff')?'\ufeff':'';
  let raw=text.slice(bom.length);
  const formattingOptions={insertSpaces:!/\n\t/.test(raw),tabSize:2,eol:raw.includes('\r\n')?'\r\n':'\n'};
  const at=(keys:Field):Node=>{
    const n=findNodeAtLocation(parseTree(raw)!,keys);
    requireUI(n);return n;
  };
  function write(keys:Field,value:unknown,insert=false){
    raw=applyEdits(raw,modify(raw,keys,value,{isArrayInsertion:insert,formattingOptions}));
  }
  function replace(n:Node,value:string){raw=raw.slice(0,n.offset)+value+raw.slice(n.offset+n.length)}
  const name=op.name??'';
  const payload=op.valueJson!==undefined?strictJson(op.valueJson):undefined;
  validateValue(payload);
  let select:string|undefined;
  if(kind==='uiDefs'){
    requireUI(Array.isArray(doc.ui_defs)&&/^ui\/[^\\:\s]+\.json$/.test(name)&&name.split('/').every(k=>k!=='.'&&k!=='..'&&safe(k))
      &&!['ui/_ui_defs.json','ui/_global_variables.json'].includes(name));
    const i=doc.ui_defs.indexOf(name);
    if(op.action==='register'){
      requireUI(i===-1);write(['ui_defs',doc.ui_defs.length],name,true);
    }else{
      requireUI(op.action==='unregister'&&i>=0);write(['ui_defs',i],undefined);
    }
  }else if(kind==='uiVariables'){
    requireUI(op.action==='variable'&&/^\$[\w.-]+$/.test(name)&&(op.clear?Object.hasOwn(doc,name):payload!==undefined));
    write([name],op.clear?undefined:payload);
  }else if(kind==='uiTexture'){
    requireUI(op.action==='slice'&&!Array.isArray(doc.frames)&&obj(payload)&&Object.keys(payload).length);
    for(const [k,v]of Object.entries(payload)){
      if(k==='base_size')requireUI(Array.isArray(v)&&v.length===2&&v.every(x=>Number.isInteger(x)&&x>0));
      else if(k==='nineslice_size'){
        const a=Array.isArray(v)?v:[v];
        requireUI((!Array.isArray(v)||v.length===4)&&a.every(x=>Number.isInteger(x)&&x>=0));
      }else requireUI(k==='tiled'&&typeof v==='boolean');
      write([k],v);
    }
  }else if(op.action==='namespace'){
    requireUI(/^[a-zA-Z_][\w-]{0,95}$/.test(name)&&safe(name));
    write(['namespace'],name);
  }else{
    requireUI(word(doc.namespace));
    const add=op.action==='add';
    const keys=add?[]:uiPath(op.node??'');
    const node=lookup(doc,keys);
    requireUI(obj(node));
    const key=String(keys.at(-1)??'');
    const from=keys.slice(0,-3);
    const index=Number(keys.at(-2));
    const top=keys.length===1;
    if(!add&&!top){
      const wrapper=lookup(doc,keys.slice(0,-1));
      requireUI(obj(wrapper)&&Object.keys(wrapper).length===1);
    }
    const family=(p:Field)=>{
      const owner=lookup(doc,p);
      if(!p.length)return Object.keys(doc);
      requireUI(obj(owner)&&(owner.controls===undefined||Array.isArray(owner.controls)));
      return (owner.controls??[]).flatMap((e:unknown)=>obj(e)?Object.keys(e):[]) as string[];
    };
    if(op.action==='binding'){
      const dest=[...keys,'bindings'],rows=node.bindings??[],i=op.index;
      requireUI(Array.isArray(rows)&&rows.length<=128);
      if(name==='override'){
        requireUI(node.bindings===undefined&&key.includes('@')&&Array.isArray(payload)&&
          payload.length>0&&payload.length<=128&&payload.every(obj));
        write(dest,payload);
      }else if(i===undefined){
        requireUI(!op.clear&&obj(payload)&&rows.length<128&&validateBinding(payload));
        if(node.bindings===undefined)write(dest,[payload]);
        else write([...dest,rows.length],payload,true);
      }else{
        requireUI(Number.isInteger(i)&&i>=0&&i<rows.length&&obj(rows[i]));
        if(name==='up'||name==='down'){
          const j=i+(name==='up'?-1:1);
          requireUI(!op.clear&&j>=0&&j<rows.length&&obj(rows[j]));
          const a=at([...dest,Math.min(i,j)]),b=at([...dest,Math.max(i,j)]);
          const left=raw.slice(a.offset,a.offset+a.length),right=raw.slice(b.offset,b.offset+b.length);
          replace(b,left);replace(a,right);
        }else if(op.clear)write([...dest,i],undefined);
        else{
          requireUI(obj(payload));
          const next={...rows[i]};
          for(const [k,v] of Object.entries(payload)){
            requireUI(bindingFields.some(f=>f===k));
            if(v===null)delete next[k];else next[k]=v;
          }
          requireUI(validateBinding(next));
          for(const k of Object.keys(payload))if(JSON.stringify(next[k])!==JSON.stringify(rows[i][k]))
            write([...dest,i,k],next[k]);
        }
      }
    }else if(op.action==='template'){
      const name=bare(key);
      requireUI(!node.anim_type&&name&&!family(from).some(k=>k!==key&&bare(k)===name));
      if(op.clear){
        requireUI(key.includes('@')&&!op.template);
        if(!node.type){
          requireUI(uiTypes.some(t=>t===op.kind));
          write([...keys,'type'],op.kind);
        }
      }else{
        requireUI(word(op.template));
        checkTemplate(doc,op.template,String(keys[0]));
      }
      const next=op.clear?name:name+'@'+op.template;
      replace(at(keys).parent!.children![0],JSON.stringify(next));
      select=pointer([...keys.slice(0,-1),next]);
    }else if(op.action==='reset'){
      requireUI(safe(name)&&Object.hasOwn(node,name)&&
        (name.startsWith('$')||key.includes('@')&&!['controls','type','factory','modifications','variables','anims'].includes(name)));
      write([...keys,name],undefined);
    }else if(op.action==='set'&&op.clear){
      requireUI(obj(payload)&&Object.keys(payload).length===1&&payload.texture===null);
      if(Object.hasOwn(node,'texture'))write([...keys,'texture'],undefined);
    }else if(op.action==='set'){
      attributes(payload);
      for(const [field,value] of Object.entries(payload)){
        if(JSON.stringify(node[field])!==JSON.stringify(value))write([...keys,field],value);
      }
    }else if(op.action==='rename'){
      if(!identifier(name))throw failure('ui.nameInvalid');
      if(family(from).some(k=>k!==key&&bare(k)===name))throw failure('ui.nameUsed');
      const next=name+key.slice(bare(key).length);
      replace(at(keys).parent!.children![0],JSON.stringify(next));
      select=pointer([...keys.slice(0,-1),next]);
    }else if(op.action==='remove'){
      write(top?keys:keys.slice(0,-1),undefined);
      select=pointer(from);
    }else{
      const copy=op.action==='duplicate';
      requireUI(add||copy||op.action==='move');
      const parent=copy?from:op.parent?uiPath(op.parent):[];
      requireUI(add||copy||(!top&&parent.length>0&&!keys.every((k,i)=>parent[i]===k)));
      const owner=lookup(doc,parent),siblings=family(parent);
      if(parent.length)requireUI(!['image','label'].includes(stringField(readField(owner,'type'))??'')&&!readField(owner,'anim_type'));
      const template=add?op.template:undefined;
      if(template){
        requireUI(!op.kind);
        checkTemplate(doc,template,String(parent[0]??''));
      }else if(add)requireUI(uiTypes.some(x=>x===op.kind));
      const moving=!add&&!copy,same=moving&&pointer(from)===pointer(parent);
      const base=name||(add?template?'instance':op.kind!:bare(key));
      requireUI(identifier(base)||moving);
      let next=base,n=2;
      if(!moving){
        if(name)requireUI(!siblings.some(k=>bare(k)===name));
        else while(siblings.some(k=>bare(k)===next))next=base+'_'+n++;
      }else{
        requireUI(!name&&(same||!siblings.some(k=>bare(k)===bare(key))));
      }
      const newKey=add?next+(template?'@'+template:''):next+key.slice(bare(key).length);
      let fragment:string|undefined;
      if(!add){const source=at(keys);fragment=raw.slice(source.offset,source.offset+source.length)}
      const kind=op.kind!;
      const data:Record<string,unknown>=add&&!template?{type:kind,size:sizeByKind[kind],offset:[0,0]}:{};
      if(add&&!template){
        if(kind==='label')data.text=name||'Text';
        if(kind==='image')data.texture='textures/ui/white';
        if(kind==='stack_panel')data.orientation='vertical';
        if(!['image','label'].includes(kind))data.controls=[];
      }
      if(add&&payload!==undefined){attributes(payload);Object.assign(data,payload)}
      if(!parent.length){
        write([newKey],data);select=pointer([newKey]);
      }else{
        let slot=copy?index+1:op.index??array(readField(owner,'controls')).length-(same?1:0);
        requireUI(Number.isInteger(slot)&&slot>=0&&slot<=array(readField(owner,'controls')).length-(same?1:0));
        if(moving){
          if(same&&slot===index)return {text,select:op.node};
          write(keys.slice(0,-1),undefined);
          // Removing an earlier sibling shifts paths into later siblings.
          const prefix=keys.slice(0,-2);
          if(prefix.every((k,i)=>parent[i]===k)&&Number(parent[prefix.length])>index)
            parent[prefix.length]=Number(parent[prefix.length])-1;
        }
        const dest=[...parent,'controls'];
        if(readField(owner,'controls')===undefined)write(dest,[]);
        write([...dest,slot],{[newKey]:data},true);
        select=pointer([...dest,slot,newKey]);
      }
      if(fragment)replace(at(uiPath(select)),fragment);
    }
  }
  const output=bom+raw;
  documentJson(path,output);
  return {text:output,select};
}
