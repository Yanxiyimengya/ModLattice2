import { isFiniteNumber, read as readField, record, text } from '../../../serialization/values';
import type {Layer,Pair,Rect,Scene} from '../../../design2d/scene';
import {supportsPixels} from '../../../design2d/pixelFont';
import {obj,word} from './check';
import {anchors,isDefinition,pointer,type UIEdit} from './uiEdit';
import {layout,anchor,clamp,num,pair} from './uiLayout';
import {applyView,bind,emptyValues,list,own,resolveName,scopeFor,type Values,type ViewBinding} from './uiBindings';
import {previewScreens,sampleFor,type UIOptions} from './uiPreviewData';
import {engineParts} from './uiEngine';

export interface UIScene extends Scene {
  nodes:Map<string,UILayer>;
  roots:UILayer[];
  primary?:UILayer;
  warnings:Set<string>;
  mode:string;
  stats:{grids:number;cells:number;instances:number;bindings:number;templates:number};
}
export interface UILayer extends Layer {
  children:UILayer[];
  attributes:Record<string,unknown>;
  declared:Record<string,unknown>;
  inherited?:Values;
  boundFields:string[];
  anchor:Pair;
  offset:Pair;
  template?:string;
  dynamic:boolean;
}
export interface Library {
  definitions:Map<string,{key:string;data:Values;ns:string}>;
  globals:Record<string,unknown>;
}
export function uiLibrary(docs:unknown[],globals:Record<string,unknown>={}):Library{
  const definitions:Library['definitions']=new Map();
  for(const doc of docs)if(obj(doc)&&word(doc.namespace)){
    for(const [key,data] of Object.entries(doc))if(isDefinition(key,data))
      definitions.set(doc.namespace+'.'+key.split('@')[0],{key,data,ns:doc.namespace});
  }
  return {definitions,globals};
}
const dimension=/^(-?(?:\d+(?:\.\d+)?|\.\d+))(%(?:cm|c|x|y)?|px)?(?:\s*([+-])\s*(\d+(?:\.\d+)?)px)?$/;
function color(v:unknown){
  return Array.isArray(v)&&v.length>=3&&v.slice(0,3).every(Number.isFinite)
    ?'rgba('+v.slice(0,3).map(x=>Math.round(clamp(x,0,1)*255)).join(',')+','+clamp(num(v[3],1),0,1)+')':undefined;
}
const dynamicKey=(s:string)=>s.startsWith('$')||s.startsWith('#')||s.startsWith('(')||s.startsWith('@');
const nameOf=(key:string)=>key.split('@')[0];
export function screenKey(doc:unknown,focus?:string){
  const fields=record(doc);
  const keys=Object.keys(fields).filter(k=>isDefinition(k,fields[k])&&!('anim_type' in fields[k]));
  const named=focus&&keys.find(k=>pointer([k])===focus||nameOf(k)===focus);
  return named||keys.find(k=>previewScreens.includes(readField(doc,'namespace')+'.'+nameOf(k)))||
    keys.find(k=>readField(doc,k,'type')==='screen'||k.endsWith('@common.base_screen')||previewScreens.includes(k.split('@')[1]))||keys[0];
}
function stateChild(fields:Values,name:string){
  if(fields.type==='button'){
    const states=['default','hover','pressed','locked'];
    const use=fields.enabled===false&&fields.locked_control?fields.locked_control:fields.default_control||'default';
    if(states.some(k=>name===k||name===fields[k+'_control']))return name===use;
  }
  if(fields.type==='toggle'){
    const use=fields.toggle_state??fields.toggle_default_state??false;
    if(/^(un)?checked/.test(name))return name===(use?'checked':'unchecked')||name===(use?'checked_default':'unchecked_default');
    for(const [k,v] of Object.entries(fields))if(k.endsWith('_control')&&v===name&&k.includes('checked'))
      return k===(use?'checked_control':'unchecked_control');
  }
  return true;
}
function visual(node:UILayer,values:Values,sample:boolean){
  const a=node.attributes;
  node.opacity=clamp(num(a.alpha,1),0,1);
  node.visible=a.visible!==false&&a.visible!==0&&a.visible!==''&&a.ignored!==true;
  node.text=typeof a.text==='number'?String(a.text):word(a.text)&&!a.text.startsWith('#')&&!a.text.startsWith('$')?a.text:undefined;
  node.pixelFont=sample&&!!node.text&&supportsPixels(node.text)&&(!a.font_type||a.font_type==='default');
  node.color=color(a.color);
  node.shadow=a.shadow===true;
  node.propagateOpacity=a.propagate_alpha===true;
  node.artwork=undefined;
  if(node.kind==='image'&&word(a.texture)&&!dynamicKey(a.texture)){
    const [r,g,b]=list(a.color);
    const tint:[number,number,number]|undefined=node.color&&isFiniteNumber(r)&&isFiniteNumber(g)&&isFiniteNumber(b)&&
      (r!==1||g!==1||b!==1)?[r,g,b]:undefined;
    const direction=['down','up','left','right'] as const;
    node.opacity*=clamp(num(readField(a,'color',3),1),0,1);
    node.artwork={key:a.texture,tint,uv:pair(a.uv)?a.uv:undefined,crop:pair(a.uv_size)?a.uv_size:undefined,
      smooth:a.bilinear===true,tiled:typeof a.tiled==='boolean'?a.tiled:undefined,
      repeat:a.tiled==='x'||a.tiled==='y'?a.tiled:undefined,
      direction:direction.find(key=>key===a.clip_direction),reveal:isFiniteNumber(a.clip_ratio)?clamp(a.clip_ratio,0,1):undefined};
  }
  if(sample)engineParts(node,values);
}

// The active definition is expanded before other roots. With a focus, inactive
// definitions remain selectable in the tree without generating their runtime rows.
export function buildUI(doc:unknown,width=320,height=180,library:Library=uiLibrary([doc]),options:UIOptions={}):UIScene{
  const primary=screenKey(doc,options.focus),ns=text(readField(doc,'namespace'))??'';
  const ref=primary?.split('@')[1];
  const namespace=previewScreens.includes(ref)?ref.split('.')[0]:ns;
  const {data:runtime,mode}=sampleFor(namespace,nameOf(primary??''),options);
  const sample=mode!=='none',stats={grids:0,cells:0,instances:0,bindings:0,templates:0};
  const scene:UIScene={width,height,roots:[],nodes:new Map(),warnings:new Set(),mode,stats};
  const warn=(s:string)=>{if(scene.warnings.size<128||s==='…')scene.warnings.add(s)};
  if(!obj(doc)||!word(ns)){warn('namespace');return scene}
  const globals=Object.assign(emptyValues(),library.globals);
  for(const [key,v] of Object.entries(runtime.values))if(key.startsWith('$'))globals[key]=v;
  const top=scopeFor(doc,globals,runtime.values);
  let budget=6000;
  function inherit(key:string,body:Values,local:string,scope:Values,values:Values,seen:string[]):{data:Values;childrenNS:string;ref?:string;missing?:boolean;inherited?:Values}{
    const own={data:body,childrenNS:local};
    const parent=key.split('@')[1];
    if(!parent)return own;
    const name=resolveName(parent.startsWith('$')?scopeFor(body,scope,values):scope,parent);
    if(!word(name))return {...own,ref:parent,missing:true};
    const target=name.replace(/^@/,'');
    const ref=target.includes('.')?target:local+'.'+target;
    const def=library.definitions.get(ref);
    if(!def||seen.includes(ref)||seen.length>=24)return {...own,ref,missing:true};
    stats.templates++;
    const base=inherit(def.key,def.data,def.ns,scopeFor(body,scope,values),values,[...seen,ref]);
    return {data:{...base.data,...body},inherited:base.data,childrenNS:body.controls===undefined?base.childrenNS:local,ref,missing:base.missing};
  }
  const delayed:{node:UILayer;binding:ViewBinding;scope:Values;values:Values}[]=[];
  const props=new Map<UILayer,Values>();
  const names=new Map<string,UILayer[]>();
  function build(key:string,source:Values,path:(string|number)[],parent:string,outer:Values,row:Values,inherited=false,
      depth=0,local=ns,enabled=true,stub=false):UILayer|undefined{
    if((!stub&&--budget<0)||depth>40){warn('…');return}
    const values:Values=Object.create(row);
    const result=stub?{data:source,childrenNS:local,ref:key.split('@')[1],missing:false,inherited:undefined}:inherit(key,source,local,outer,values,[]);
    const {data:merged,childrenNS}=result;
    const env=scopeFor(merged,outer,values);
    const bound=bind(merged,env,values,runtime,sample);
    const a=bound.fields;
    if(!enabled)a.visible=false;
    const kind=word(a.type)?a.type:key.includes('@')?'template':'panel';
    const id=pointer(path);
    const name=resolveName(env,nameOf(key));
    const dynamic=!!(merged.bindings||merged.factory||merged.variables||merged.modifications||merged.anims||merged.collection_name||
      kind==='button'||[a.text,a.visible,a.texture,a.type,a.alpha].some(v=>word(v)&&dynamicKey(v)));
    const fixed=['size','offset'].some(k=>merged[k]!==undefined&&(!Array.isArray(merged[k])||merged[k].length!==2||
      merged[k].some((x:unknown)=>!isFiniteNumber(x)&&(!word(x)||!dimension.test(x)||/%(?:c|x|y)/.test(x)))))||
      ['anchor_from','anchor_to'].some(k=>merged[k]!==undefined&&!anchors.some(anchor=>anchor===merged[k]));
    const supported=['panel','screen','input_panel','stack_panel','image','button','label','grid','factory','scroll_view','toggle'].includes(kind);
    const node:UILayer={id,parent,depth,name:word(name)?name:nameOf(key),template:result.ref,kind,attributes:a,declared:source,
      inherited:result.inherited,boundFields:bound.targets,
      x:0,y:0,width:0,height:0,offset:[0,0],anchor:anchor(a.anchor_to),visible:true,
      clip:a.clips_children===true||kind==='scroll_view',opacity:1,order:num(a.layer),dynamic,
      children:[],readOnly:inherited,fixed:fixed||bound.targets.some(k=>k==='offset'||k==='size'),cumulativeOrder:!parent,
      container:!['image','label','factory'].includes(kind)&&(merged.controls===undefined||Array.isArray(source.controls)),
      fill:kind==='button'&&!readField(merged.controls,'length')&&!sample?'#5a726d':undefined,
      fontSize:clamp(num(a.font_scale_factor,1)*(a.font_size==='large'?14:10),2,192),
      align:a.text_alignment==='left'?'left':a.text_alignment==='right'?'right':'center',
      placeholder:!sample&&!supported&&!readField(merged.controls,'length')?String(a.renderer??kind):undefined};
    scene.nodes.set(id,node);
    if(stub)return node;
    visual(node,values,sample);
    props.set(node,values);
    if(!names.has(node.name))names.set(node.name,[]);
    names.get(node.name)!.push(node);
    for(const binding of bound.delayed)delayed.push({node,binding,scope:env,values});
    stats.bindings+=list(resolveName(env,merged.bindings)).length;
    if(node.visible){
      if(result.missing)warn('@'+result.ref);
      if(dynamic)warn('bindings');
      if(fixed&&!inherited)warn('layout');
      if(!supported)warn(word(a.renderer)?a.renderer:kind);
    }
    if(!node.visible&&inherited&&!bound.delayed.length)return node;
    const collection=word(a.collection_name)?own(runtime.collections,a.collection_name):undefined;
    const items=collection??[];
    const cell=(i:number)=>{
      const data=Object.create(row);
      if(obj(items[i]))for(const [k,v] of Object.entries(items[i]))if(k.startsWith('#')||k.startsWith('$'))data[k]=v;
      data['#collection_index']=i;
      return data;
    };
    const cols=pair(a.grid_dimensions)?clamp(Math.floor(a.grid_dimensions[0]),0,128):0;
    const rows=pair(a.grid_dimensions)?clamp(Math.floor(a.grid_dimensions[1]),0,128):0;
    if(kind==='grid')stats.grids++;
    const occupied=new Set<number>();
    function append(k:string,entry:Values,i:number,generated=false){
      if(budget<=0){warn('…');return}
      const childEnabled=stateChild(a,nameOf(k));
      const generatedPath=generated?[...path,'$preview',i,k]:[...path,'controls',i,k];
      const position=resolveName(env,entry.grid_position);
      const slot=kind==='grid'&&pair(position)?position[0]+cols*position[1]:i;
      const child=build(k,entry,generatedPath,id,env,generated||kind==='grid'?cell(slot):row,
        generated||inherited||k.startsWith('$')||merged.controls!==source.controls||Object.keys(readField(merged,'controls',i)??{}).length!==1,
        depth+1,childrenNS,childEnabled);
      if(child){
        if(kind==='grid'){occupied.add(slot);stats.cells++}
        if(generated)stats.instances++;
        node.children.push(child);
      }
    }
    const controls=resolveName(env,merged.controls);
    if(Array.isArray(controls)){
      for(const [i,entry] of controls.entries()){
        if(budget<=0){warn('…');break}
        if(!obj(entry))continue;
        for(const [k,v] of Object.entries(entry))if(isDefinition(k,v)||(k.startsWith('$')&&obj(v)))append(k,v as Values,i);
      }
    }else if(controls!==undefined)warn('controls');
    if(kind==='grid'&&word(a.grid_item_template)&&cols&&rows){
      const total=cols*rows;
      if(total>512)warn('…');
      for(let i=0;i<Math.min(total,512)&&budget>0;i++)if(!occupied.has(i)){
        const ref=a.grid_item_template.replace(/^@/,'');
        append('cell_'+i+'@'+ref,{grid_position:[i%cols,Math.floor(i/cols)]},i,true);
      }
      if(budget<=0)warn('…');
    }
    const factory=kind==='factory'?a:obj(a.factory)?a.factory:undefined;
    if(factory){
      const key=word(factory.name)?factory.name:node.name;
      const choice=own(runtime.factories,key);
      const count=word(a.collection_name)?num(a.collection_length,items.length):choice?1:0;
      if(count>512)warn('…');
      for(let i=0;i<Math.min(512,count)&&budget>0;i++){
        const type=items[i]?.type??choice;
        const template=word(type)&&obj(factory.control_ids)?own(factory.control_ids,type):factory.control_name;
        const ref=resolveName(env,template);
        if(!word(ref)){warn('factory:'+key);continue}
        append('row_'+i+'@'+ref.replace(/^@/,''),{},i,true);
      }
      if(budget<=0)warn('…');
    }
    return node;
  }
  const keys=Object.keys(doc).filter(k=>isDefinition(k,doc[k])&&!('anim_type' in doc[k]));
  const byKey=new Map<string,UILayer>();
  for(const k of [primary,...keys.filter(k=>k!==primary)]){
    if(!k)continue;
    const stub=k!==primary&&(options.focus!==undefined||budget<=0);
    if(budget<=0)warn('…');
    const definition=doc[k];
    if(!obj(definition))continue;
    const root=build(k,definition,[k],'',top,runtime.values,false,0,ns,true,stub);
    if(root)byKey.set(k,root);
    if(stub||!root)continue;
    // Evaluate referenced controls first, including forward references. Bound the
    // depth and leave cycles unresolved instead of repeatedly mutating the scene.
    const links=new Map<UILayer,typeof delayed>();
    for(const entry of delayed){
      if(!links.has(entry.node))links.set(entry.node,[]);
      links.get(entry.node)!.push(entry);
    }
    const resolving=new Set<UILayer>(),failed=new Set<UILayer>();
    function evaluate(node:UILayer):boolean{
      if(resolving.has(node)||resolving.size>=48){warn('bindings');return false}
      const pending=links.get(node);
      if(!pending)return !failed.has(node);
      resolving.add(node);
      for(const {binding,scope,values} of pending){
        if(!binding.source){
          applyView(binding,scope,values,node.attributes,values);
          visual(node,values,sample);
          continue;
        }
        const candidates=names.get(binding.source)??[];
        // Vanilla inventory cell skins and modifier icons bind to their named
        // owner (bg / overlay) in the same scope as their sibling controls.
        let base=node.parent,match=candidates.find(n=>n.parent===base&&n!==node)
          ??candidates.find(n=>n.id===base);
        // The local branch includes descendants, e.g. a form row tests its
        // own child image. Never borrow an icon from the next collection row.
        if(!base)base=node.id;
        if(candidates.length)for(let i=0;i<(binding.sibling?1:58)&&base&&!match;i++){
          match=candidates.find(n=>n!==node&&(n.id===base||n.id.startsWith(base+'/')));
          base=scene.nodes.get(base)?.parent??'';
        }
        if(!match)continue;
        if(!evaluate(match)){failed.add(node);continue}
        applyView(binding,scope,props.get(match)!,node.attributes,values);
        visual(node,values,sample);
      }
      resolving.delete(node);
      links.delete(node);
      return !failed.has(node);
    }
    for(const node of links.keys())evaluate(node);
    delayed.length=0;names.clear();props.clear();
    layout(root,width,height);
    if(k===primary&&runtime.values['#preview_reticle']&&root.kind==='screen'){
      const x=width/2-root.x,y=height/2-root.y;
      root.parts=[{x:x-4,y,width:9,height:1,fill:'#fff'},{x,y:y-4,width:1,height:9,fill:'#fff'}];
    }
  }
  scene.roots=keys.flatMap(k=>byKey.has(k)?[byKey.get(k)!]:[]);
  scene.primary=byKey.get(primary);
  return scene;
}
function shifted(value:unknown,before:number,delta:number){
  if(delta===0&&value!=null)return value;
  if(word(value)){
    const m=dimension.exec(value);
    if(m?.[2]==='%'){
      const change=Math.round(((m[3]==='-'?-1:1)*Number(m[4]||0)+delta)*100)/100;
      return m[1]+'%'+(change?(change<0?' - ':' + ')+Math.abs(change)+'px':'');
    }
  }
  return Math.round((before+delta)*100)/100;
}
export function frameEdit(n:UILayer,r:Rect,parent?:UILayer):UIEdit|undefined{
  if(n.fixed||n.readOnly)return;
  const change:Record<string,unknown>={};
  const dw=r.width-n.width,dh=r.height-n.height;
  const stack=parent?.kind==='stack_panel',horizontal=parent?.attributes.orientation==='horizontal';
  const dx=r.x-n.x+dw*(stack&&horizontal?0:n.anchor[0]);
  const dy=r.y-n.y+dh*(stack&&!horizontal?0:n.anchor[1]);
  const {size,offset}=n.attributes;
  if(dw||dh)change.size=[shifted(readField(size,0),n.width,dw),shifted(readField(size,1),n.height,dh)];
  if(dx||dy)change.offset=[shifted(readField(offset,0),n.offset[0],dx),shifted(readField(offset,1),n.offset[1],dy)];
  if(Object.keys(change).length)return {action:'set',node:n.id,valueJson:JSON.stringify(change)};
}
