import {alive,check,codeOf,object,ToolReplyError,type Dict,type Json} from '../node/data';
import type {Workspace} from './live';
import {entryPoints,type Spec} from '../../protocols/entryPoints';

function resolveRefs(value:Json,rows:unknown[]):Json{
  if(Array.isArray(value))return value.map(v=>resolveRefs(v,rows));
  if(!object(value))return value;
  if(typeof value.$ref==='string'&&Object.keys(value).length===1&&/^\d+\./.test(value.$ref)){
    const [index,...fields]=value.$ref.split('.');
    let result=rows[Number(index)];
    for(const field of fields){
      check((object(result)||Array.isArray(result))&&Object.hasOwn(result,field),'bad_args');
      result=Reflect.get(result,field);
    }
    check(typeof result==='string'||typeof result==='number'||typeof result==='boolean','bad_args');
    return result;
  }
  return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,resolveRefs(v,rows)]));
}

// Keep signatures, diagnostics, IDs and public hashes. The full review
// stays available on demand and still drives approval and commit.
function compact(result:unknown,full?:boolean){
  if(full||!object(result))return result;
  const data=object(result.value)?result.value:result;
  if(!Array.isArray(data.files)||!(data.saved||data.changed||data.baseline))return result;
  const {baseline,placement,files,...summary}=data;
  const trimmed={...summary,files:files.map(file=>{
    if(!object(file))return file;
    const {edit,patches,...row}=file;
    return row;
  }),...(object(placement)?{virtualFolder:placement.virtualFolder}:{})};
  return data===result?trimmed:{...result,value:trimmed};
}

// Only normalize text inputs that the host parses as source code. Paths, exact
// find/replace strings and external MCP arguments must remain byte-for-byte intact.
function sourceInput(name:string,input:Dict):Dict{
  const key=['script_create','script_preview','document_edit'].includes(name)?'source':
    name==='run_command'&&input.command==='node'?'script':undefined;
  if(!key)return input;
  const source=input[key];
  return typeof source==='string'&&source.includes('\r\n')?{...input,[key]:source.replaceAll('\r\n','\n')}:input;
}

function valid(op:unknown):asserts op is {name:string;arguments?:Dict;full?:boolean}{
  check(object(op)&&typeof op.name==='string'&&/^[a-zA-Z0-9_.-]{1,128}$/.test(op.name)&&
    Object.keys(op).every(k=>k==='name'||k==='arguments'||k==='full')&&
    (op.full===undefined||typeof op.full==='boolean')&&(op.arguments===undefined||object(op.arguments)),'bad_args');
}

// Keep the protocol surface stable. The underlying workspace owns permissions,
// revision checks, receipts and schema validation for every individual step.
export function compactWorkspace(work:Workspace):Workspace{
  return {async list(){return entryPoints;},async call(name,args,signal){
    if(name==='project_tools'){
      const {query,names}=args;
      if(Array.isArray(names)&&(names.length===0||names.length>8))
        throw new ToolReplyError('bad_args input.names expects 1..8 operation names. Split larger schema requests.');
      check(Object.keys(args).every(k=>k==='query'||k==='names')&&
        (query===undefined||typeof query==='string'&&query.length<=128)&&
        (names===undefined||Array.isArray(names)&&names.length>0&&names.length<=8&&names.every(n=>typeof n==='string')),'bad_args');
      const all=(await work.list(signal)) as (Spec&{tags?:string[]})[];
      if(Array.isArray(names))return {tools:all.filter(t=>names.includes(t.name)).map(({tags,...spec})=>spec),
        missing:names.filter(n=>!all.some(t=>t.name===n))};
      if(!query)return {names:all.map(t=>t.name)};
      const words=String(query).toLowerCase().split(/[ ,，]+/).filter(Boolean);
      return {tools:all.filter(t=>words.some(q=>[t.name,t.description,...t.tags??[]].some(v=>v.toLowerCase().includes(q))))
        .map(({name,description})=>({name,description:description.slice(0,180)}))};
    }
    if(name==='project_call'){
      valid(args);
      return compact(await work.call(args.name,sourceInput(args.name,args.arguments??{}),signal),args.full);
    }
    if(name==='project_batch'){
      const {steps}=args;
      check(Object.keys(args).length===1&&Array.isArray(steps)&&steps.length>0&&steps.length<=12,'bad_args');
      for(const step of steps){
        valid(step);
        check(/^(content_|script_|artwork_|texture_|item_|worldgen_|block_|document_|resource_organize$|project_validate$|index_search$|workspace_status$|translation_)/.test(step.name)
          &&step.name!=='item_undo_create','denied');
      }
      const results:unknown[]=[];
      for(const step of steps){
        alive(signal);
        valid(step);
        try{
          const input=resolveRefs(step.arguments??{},results);
          check(object(input),'bad_args');
          const result=await work.call(step.name,sourceInput(step.name,input),signal);
          const value=object(result)&&object(result.value)?result.value:result;
          results.push(compact(result,step.full));
          if(object(value)&&value.verified===false)return {completed:results.length-1,failed:results.length-1,results};
        }catch(e){
          alive(signal);
          return {completed:results.length,failed:results.length,results,error:e instanceof ToolReplyError?e.feedback:codeOf(e)};
        }
      }
      return {completed:results.length,results};
    }
    check(entryPoints.some(t=>t.name===name),'denied');
    return work.call(name,args,signal);
  }};
}
