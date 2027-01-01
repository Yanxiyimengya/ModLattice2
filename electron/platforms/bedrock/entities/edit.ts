import {read} from '../../../serialization/values';
import {findNodeAtLocation,parseTree} from 'jsonc-parser';
import {documentJson,object,patch} from '../bedrock';
import {failure} from '../../../i18n';
import {renameKey,entries} from '../controllers/model';
import {validAlias} from '../animationLinks';
import {client,root,combinations,type Path,type Data} from './schema';

export type Edit=(text:string,file?:string)=>string;
export function readAt(value:unknown,path:Path):unknown {
  return read(value,...path);
}
function range(text:string,path:Path){
  const n=findNodeAtLocation(parseTree(text.replace(/^\uFEFF/,' '))!,path);
  if(!n)throw failure('errors.fieldStructure');
  return {start:n.offset,end:n.offset+n.length,raw:text.slice(n.offset,n.offset+n.length)};
}
// Keep numeric spellings, extension objects and array order on moves. Never reserialize the document.
export function put(path:Path,value:unknown):Edit{
  return (text,file='')=>{
    const before=readAt(documentJson(file,text),path);
    if(before===value)return text;
    if(before!==undefined && value!==undefined && typeof before!==typeof value){
      if(object(before)||Array.isArray(before))throw failure('errors.fieldStructure');
      const at=range(text,path);
      return text.slice(0,at.start)+JSON.stringify(value)+text.slice(at.end);
    }
    return patch(text,path,value,file);
  };
}
export const batch=(...ops:Edit[]):Edit=>(text,file)=>ops.reduce((doc,edit)=>edit(doc,file),text);
export function append(path:Path,value:unknown):Edit{
  return (text,file='')=>{
    const list=readAt(documentJson(file,text),path);
    if(list===undefined)return patch(text,path,[value],file);
    if(Array.isArray(list))return patch(text,[...path,list.length],value,file);
    if(!object(list))throw failure('errors.fieldStructure');
    const at=range(text,path);
    return text.slice(0,at.start)+'['+at.raw+', '+JSON.stringify(value)+']'+text.slice(at.end);
  };
}
export function removeAt(path:Path,index:number):Edit{
  return (text,file='')=>{
    const old=readAt(documentJson(file,text),path);
    if(!Array.isArray(old) || !Object.hasOwn(old,index))throw failure('errors.fieldStructure');
    return patch(text,old.length===1?path:[...path,index],undefined,file);
  };
}
export function move(path:Path,index:number,delta:-1|1):Edit{
  return (text,file='')=>{
    const i=Math.min(index,index+delta),a=range(text,[...path,i]),b=range(text,[...path,i+1]);
    return text.slice(0,a.start)+b.raw+text.slice(a.end,b.start)+a.raw+text.slice(b.end);
  };
}
export function combine(path:Path,mode:string):Edit{
  return (text,file='')=>{
    if(!combinations.some(v=>v===mode))throw failure('errors.fieldStructure');
    const data=readAt(documentJson(file,text),path);
    const old=combinations.find(v=>Array.isArray(read(data,v)));
    if(old)return old===mode?text:renameKey(text,[...path,old],mode);
    const at=range(text,path);
    return text.slice(0,at.start)+'{"'+mode+'":'+(Array.isArray(data)?at.raw:'['+at.raw+']')+'}'+text.slice(at.end);
  };
}
export function changeName(path:Path,next:string|null,used:string[]=[]):Edit {
  return (text,file='')=>{
    const key=String(path.at(-1));
    if(next===key)return text;
    if(used.includes(key))throw failure('mob.inUse',{name:key});
    if(next===null)return patch(text,path,undefined,file);
    if(!/^[a-zA-Z_][\w.-]*(?::[\w.-]+)?$/.test(next) || (path.includes('properties')&&!next.includes(':'))
      || Object.hasOwn(readAt(documentJson(file,text),path.slice(0,-1))??{},next))throw failure('mob.invalidName');
    return renameKey(text,path,next);
  };
}
export function animate(side:'rp'|'bp',alias:string,condition:string|null):Edit{
  const path=[side==='rp'?client:root,'description','scripts','animate'];
  return (text,file='')=>{
    const rows=readAt(documentJson(file,text),path);
    if(rows!==undefined && !Array.isArray(rows))throw failure('errors.fieldStructure');
    const matches=entries(rows).filter(row=>row.name===alias);
    if(matches.length>1||matches.some(row=>!row.simple))throw failure('errors.fieldStructure');
    const item=matches[0];
    if(condition===null)return item?removeAt(path,item.index)(text):text;
    const value=condition.trim()?{[alias]:condition}:alias;
    if(!item)return append(path,value)(text);
    const at=range(text,[...path,item.index]);
    return text.slice(0,at.start)+JSON.stringify(value)+text.slice(at.end);
  };
}
export function assignMotion(side:'rp'|'bp',alias:string,id:string|null):Edit{
  if(!validAlias(alias))return ()=>{throw failure('assets.invalidAlias');};
  const path=[side==='rp'?client:root,'description','animations',alias];
  return id?put(path,id):batch(animate(side,alias,null),put(path,undefined));
}
export function actions(node:Data,path:Path){
  const out:{value:Data;path:Path;depth:number;sequence:string;index:number}[]=[];
  function visit(value:Data,at:Path,depth:number,sequence:string,index:number){
    if(!object(value))return;
    out.push({value,path:at,depth,sequence,index});
    for(const k of ['sequence','randomize']) if(Array.isArray(value[k]))
      value[k].forEach((v:Data,i:number)=>visit(v,[...at,k,i],depth+1,k,i));
  }
  visit(node,path,0,'',0);
  return out;
}
