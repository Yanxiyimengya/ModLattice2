import ts from 'typescript';
import {emittedPath as output,parseScript,resolveScript} from './scriptSource';
import type {JavaVersion,Loader,PortableAction} from '../../../application/itemTargets';
import {compileActions} from './actions';
import type {ScriptResources,ScriptRule} from './scriptFunctions';
import {scriptProgram} from './scriptProgram';

type Item={food?:unknown;actions?:PortableAction[]};
export type Subscription={text:string;priority:number;scope?:string};
export function compileBundle(sources:Map<string,Subscription>,items:ReadonlyMap<string,Item>,
  resources:ScriptResources,loader:Loader,fail:(path:string,why:string)=>never,mc?:JavaVersion){
  const rules:ScriptRule[]=[],scripts:ReturnType<typeof scriptProgram>[]=[];
  const byPath=new Map<string,ScriptRule[]>();
  const exports=new Map<string,ReadonlySet<string>>();
  const clients=new Set<string>(),keys=new Set<string>(),messages=new Set<string>();
  // Commit literal item actions only after the entire graph is valid.
  const staged=new Map([...items].map(([k,v])=>[k,{...v}]));
  const byName=new Map<string,string>(),pending=new Set<string>();
  for(const path of sources.keys()){
    const name=output(path);
    if(byName.has(name))fail(path,'duplicate module '+name);
    byName.set(name,path);
  }
  function visit(path:string){
    const name=output(path);
    if(exports.has(name))return;
    if(pending.has(name))fail(path,'circular import '+name);
    pending.add(name);
    const {text}=sources.get(path)!;
    const parsed=parseScript(text,path,why=>fail(path,why));
    const deps:string[]=[];
    for(const stmt of parsed.file.statements){
      if(!ts.isImportDeclaration(stmt)||parsed.typeOnly(stmt)||!ts.isStringLiteral(stmt.moduleSpecifier))continue;
      const spec=stmt.moduleSpecifier.text;
      if(!spec.startsWith('.')&&!spec.startsWith('/'))continue;
      const target=byName.get(resolveScript(path,spec));
      if(!target)fail(path,'unavailable module '+spec);
      visit(target);
      deps.push(output(target));
    }
    const fallback=Symbol();
    try{
      byPath.set(path,compileActions(parsed,staged,()=>{throw fallback;},resources));
      exports.set(name,new Set());
    }catch(error){
      if(error!==fallback)throw error;
      const compiled=scriptProgram(parsed,path,why=>fail(path,why),loader,exports,sources.get(path)!.scope,mc,resources.particles);
      if(compiled.client)clients.add(name);
      for(const dep of deps)if(clients.has(dep)!==clients.has(name))fail(path,'client/server module boundary: '+dep);
      for(const key of compiled.keys??[]){
        if(keys.has(key.id)||keys.size>=32)fail(path,'duplicate key or limit of 32 exceeded: '+key.id);
        keys.add(key.id);
      }
      for(const msg of compiled.messages??[]){
        if(messages.has(msg.id)||messages.size>=64)fail(path,'duplicate message or limit of 64 exceeded: '+msg.id);
        messages.add(msg.id);
      }
      scripts.push(compiled);
      exports.set(name,new Set(compiled.exports));
    }
    pending.delete(name);
  }
  const order=[...sources].sort(([a,x],[b,y])=>x.priority-y.priority||a.localeCompare(b,'en'));
  for(const [path] of order)visit(path);
  for(const [key,item] of staged)if(item.actions)items.get(key)!.actions=item.actions;
  // Data-pack function IDs must remain stable when an entry imports a helper.
  for(const [path] of order)rules.push(...byPath.get(path)??[]);
  return {rules,scripts};
}
