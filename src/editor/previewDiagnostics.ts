import { inject, onBeforeUnmount, onDeactivated, provide, shallowReactive, type InjectionKey } from 'vue';
import { findNodeAtLocation, parseTree, type JSONPath } from 'jsonc-parser';
import { readLocation } from '../../electron/diagnostics/location';
import { msg, type Text } from '../../electron/i18n';
import type { LogEntry, useOutput } from './consoleMessages';
import type { useDocuments } from './documents';

type Documents = ReturnType<typeof useDocuments>;
type Report = (token:symbol, path?:string, message?:Text, runtime?:boolean,level?:'warning'|'error') => void;
const key: InjectionKey<Report> = Symbol('preview-diagnostics');

// Resolve against the current model when clicked. A related RP document might
// not be open yet, and a draft may have shifted since validation.
export function sourceAction(docs:Documents,path:string,keys:JSONPath=[],point?:{line:number;column:number}):LogEntry['action'] {
  return {icon:'arrowUpRight',label:msg('workbench.goTo'),primary:true,tooltip:[path,...keys].join(', '),
    async run(){
      if(point&&!keys.length)return docs.navigate(path,{
        startLineNumber:point.line,endLineNumber:point.line,startColumn:point.column,endColumn:point.column,
      });
      await docs.open(path);
      if(docs.selected.value!==path)return;
      const model=docs.current.value?.model;
      if(!model || !keys.length)return docs.navigate(path);
      const root=parseTree(model.getValue());
      const at=[...keys];
      while(at.length && root && !findNodeAtLocation(root,at))at.pop();
      const value=root && at.length ? findNodeAtLocation(root,at) : undefined;
      const component=at[0]==='minecraft:entity'&&(at.at(-2)==='components'||at.at(-3)==='component_groups');
      const node=component&&value?.parent?.type==='property'?value.parent.children?.[0]:value;
      if(!node)return docs.navigate(path);
      const a=model.getPositionAt(node.offset),b=model.getPositionAt(node.offset+node.length);
      return docs.navigate(path,{startLineNumber:a.lineNumber,startColumn:a.column,endLineNumber:b.lineNumber,endColumn:b.column});
    }};
}

export function providePreviewDiagnostics(docs:Documents,output:ReturnType<typeof useOutput>,
  available:(path:string)=>boolean,locateAsset:(path:string)=>void){
  // A material read can fail while the canvas belongs to a block or model.
  // Only a verified project member can replace that owner as the action target.
  function located(row:LogEntry):LogEntry {
    if (row.marker || row.action && row.source!=='WebGL' || typeof row.message==='string') return row;
    const at=readLocation(row.message.location);
    if (at?.channel!=='readDocument' || !at.path || !available(at.path)) return row;
    const {path,field,line,column=1}=at;
    const message=row.message.key==='errors.file' && row.message.params?.path===path
      ? row.message : msg('errors.file',{path,reason:row.message});
    const link=sourceAction(docs,path,field,line?{line,column}:undefined);
    return {...row,path,message,action:link && {...link,run(){
      if (!available(path)) return;
      if (/\.(png|tga)$/i.test(path)) return locateAsset(path);
      return link.run();
    }}};
  }
  const live=shallowReactive(new Map<symbol,LogEntry>());
  provide(key,(token,path,message,runtime,level='error')=>{
    live.delete(token);
    if(!path || !message)return;
    const row={path,message,source:'WebGL',level,action:sourceAction(docs,path)};
    if(runtime) output.append(row);
    else live.set(token,{...row,id:JSON.stringify(['preview',path,message])});
  });
  return (rows:LogEntry[],resolved:ReadonlyMap<string,{ids:string[];text:string}>,clientPath?:string,clientText?:string)=>{
    const result:LogEntry[]=[];
    const seen=new Set<string>();
    const references=new Set<string>();
    const byPath=new Map(docs.files.map(doc=>[doc.path,doc]));
    const ref=(path:string,id:unknown)=>JSON.stringify([path,id]);
    for(const [path,{ids}] of resolved)for(const id of ids)references.add(ref(path,id));
    const lines=new Map<string,string[]>();
    for(const item of [...rows,...live.values()]){
      const row=located(item);
      const params=typeof row.message==='object'?row.message.params:undefined;
      const reason=params?.reason ?? row.message;
      const path=row.path ?? (typeof params?.path==='string'?params.path:undefined);
      const doc=path && byPath.get(path);
      if(path && typeof reason==='object' && reason && 'key' in reason && 'params' in reason){
        const p=reason.params as Record<string,unknown>|undefined;
        const id=reason.key==='preview.noModel'||reason.key==='ac.resource'?p?.id:
          reason.key==='mob.missing'||reason.key==='preview.noTexture'?p?.name:
          reason.key==='inspector.noTexture'?p?.icon:undefined;
        if(typeof id==='string')references.add(ref(path,id));
      }
      if(path && row.referenceRange && references.size){
        const range=row.referenceRange;
        let literal=doc&&doc.model?.getValueInRange(range);
        if(!literal && range.startLineNumber===range.endLineNumber){
          const raw=path===clientPath?clientText:resolved.get(path)?.text;
          if(raw&&!lines.has(path))lines.set(path,raw.split(/\r?\n/));
          literal=lines.get(path)?.[range.startLineNumber-1]?.slice(range.startColumn-1,range.endColumn-1);
        }
        if(literal && references.has(ref(path,literal.replace(/^"|"$/g,''))))continue;
      }
      const signature=JSON.stringify([path,reason]);
      // The native validator owns field ranges. Suppress only a second
      // report of the same failure by a canvas or an overlapping inspector.
      if(seen.has(signature) && (row.source==='WebGL'||!row.action&&!row.location))continue;
      seen.add(signature);
      if(path && !row.action && (doc && doc.model || /\.jsonc?$/i.test(path))) {
        const keys=typeof reason==='object' && reason && 'key' in reason && reason.key==='inspector.noTexture'?
          ['minecraft:item','components','minecraft:icon']:[];
        result.push({...row,path,action:sourceAction(docs,path,keys)});
      }else result.push(row);
    }
    return result;
  };
}

export function usePreviewDiagnostics(){
  const report=inject(key,undefined);
  const token=Symbol();
  function clear(){report?.(token);}
  onBeforeUnmount(clear);
  onDeactivated(clear);
  return {clear,report:(path:string,value:Text,runtime=false,level?:'warning'|'error')=>report?.(token,path,value,runtime,level)};
}
