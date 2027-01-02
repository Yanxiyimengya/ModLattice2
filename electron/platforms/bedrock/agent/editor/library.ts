import type { LogicalLocation } from '../../../../application/platform';
import { check, object, type Dict, type Json } from '../../../../agent/core/data';
import { str } from '../../../../agent/core/schema';
import type { Invocation,Tool } from '../../../../agent/core/protocol';
import type { Catalog } from '../../bedrock';
import { projectPath } from '../content';
import type { ProjectAccess } from '../ports';

export const virtualFolder=str(256,'Relative library folder, e.g. Items/Spells. Creates parents. Omit for root.');
export type LibraryCatalog=Catalog & {locations?:ReadonlyMap<string,LogicalLocation>};

type Address={resourceId:string;path:string;kind:string};
const cache=new WeakMap<LibraryCatalog,Library>();

// The projection path stays private to the adapter. Only indexed documents
// can acquire aliases. Resource IDs are the persisted owners, never a hash
// of a virtual name, an atlas key or an identifier from the game.
class Library {
  private addresses=new Map<string,Address>();
  private paths=new Map<string,string>();
  private logical=new Map<string,string>();
  constructor(private catalog:LibraryCatalog) {
    const {roots,locations}=catalog;
    const kinds=new Map(catalog.objects.map(e=>[e.path,e.kind]));
    for(const {path:alias,virtualPath:path,folder} of catalog.entries??[]){
      const resourceId=locations?.get(alias)?.owner;
      if(folder||!path||!resourceId||!projectPath(alias)||path.length>260)continue;
      const kind=kinds.get(alias)??(alias.endsWith('/manifest.json')?'manifest':'file');
      this.addresses.set(alias,{path,resourceId,kind});
      this.paths.set(path,alias);
      this.paths.set(resourceId,alias);
      for(const side of ['bp','rp'] as const){
        const root=roots[side];
        if(root!==undefined&&alias.startsWith(root))this.logical.set(side.toUpperCase()+'/'+alias.slice(root.length),alias);
      }
    }
  }
  address(path:string) { return this.addresses.get(path); }
  name(path:string) {
    const current=this.address(path);
    if (current) return current.path;
    // Supporting documents (e.g. a new atlas) may not exist yet at preview time.
    const {bp,rp}=this.catalog.roots;
    if(bp&&path.startsWith(bp))return '/'+path.slice(bp.length);
    if(rp&&path.startsWith(rp))return '/'+path.slice(rp.length);
    return path;
  }
  resolve(value:string) { return this.paths.get(value)??value; }
  physical(value:string) { return this.logical.get(value)??value; }
}

export function library(catalog:LibraryCatalog) {
  if (!catalog.locations) return;
  let index=cache.get(catalog);
  if (!index) cache.set(catalog,index=new Library(catalog));
  return index;
}

export function address(catalog:LibraryCatalog,path:string) {
  return library(catalog)?.address(path)??{path};
}

const projectFields:Record<string,string[]>={
  particle_preview:['path'],particle_compare:['path','candidatePath'],particle_tune:['path'],
  project_read:['path','paths'],project_diff:['path'],document_inspect:['path'],project_image:['path'],
  worldgen_preview:['path'],worldgen_edit:['path'],block_preview:['path'],block_edit:['path'],document_preview:['path'],document_edit:['path'],document_save:['path'],resource_references:['resource'],
  texture_preview:['path'],texture_register:['path'],script_lsp:['path'],molang_check:['path'],ui_preview:['path'],
  content_create:['structureFrom'],content_preview:['structureFrom'],subpack_copy:['source'],subpack_copy_preview:['source'],
  resource_delete:['paths'],resource_delete_preview:['paths'],resource_move:[],resource_move_preview:[],
};
const itemTools=new Set(['item_read','model_inspect','item_edit','item_preview','item_save','stack_change','stack_preview','stack_apply','stack_verify']);
function resolveInput(index:Library,catalog:LibraryCatalog,name:string,args:Dict) {
  const input={...args};
  for (const field of Object.hasOwn(projectFields,name)?projectFields[name]:[]) {
    const value=input[field];
    if (typeof value==='string') input[field]=index.resolve(value);
    else if (Array.isArray(value)) input[field]=value.map(p=>typeof p==='string'?index.resolve(p):p);
  }
  if (itemTools.has(name) && typeof input.resource==='string') {
    let path=index.resolve(input.resource);
    if(['item_read','item_preview','item_edit'].includes(name)&&path===input.resource&&/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(path)){
      const items=catalog.objects.filter(e=>e.kind==='item'&&e.id===path);
      if(items.length===1&&index.address(items[0]!.path))path=items[0]!.path;
    }
    const side=name==='model_inspect'?'rp':'bp';
    const prefix=catalog.roots[side];
    if (index.address(path) && prefix!==undefined && path.startsWith(prefix))
      input.resource=side.toUpperCase()+'/'+path.slice(prefix.length);
  }
  if (name.startsWith('item_') && typeof input.icon==='string') input.icon=index.resolve(input.icon);
  return input;
}

// Adapt only known address fields. JSON pointers, source text, external
// filenames, native API arguments and the host's exact approval are untouched.
function present(index:Library,name:string,value:Json):Json {
  if (!object(value)) return value;
  const row={...value};
  // Here path is a component pointer. Keep it intact for the exact preview check.
  if(name==='stack_preview'&&typeof row.resource==='string')
    return {...row,resource:index.address(index.physical(row.resource))?.resourceId??row.resource};
  const show=(v:Json):Json=>typeof v==='string'?index.name(index.physical(v)):v;
  const file=(v:Json):Json=>object(v) && typeof v.path==='string'?{...index.address(v.path),...v,path:show(v.path)}:v;
  if ((name==='resource_move'||name==='resource_move_preview')&&Array.isArray(row.moves)) {
    row.moves=row.moves.map(move=>{
      if(!object(move))return move;
      const path=show(move.path),destination=show(move.destination);
      return {...move,from:path,to:destination,path,destination};
    });
  }
  if (typeof row.path==='string' || typeof row.resource==='string') {
    const path=typeof row.path==='string'?row.path:index.physical(String(row.resource));
    const info=index.address(path);
    if (info) {
      Object.assign(row,info,{kind:row.kind??info.kind});
      if (typeof row.resource==='string') row.resource=info.resourceId;
    } else {
      if (typeof row.path==='string') row.path=show(row.path);
      if (typeof row.resource==='string') row.resource=show(row.resource);
    }
  }
  for (const field of ['resources','removed','updated']) if (Array.isArray(row[field])) row[field]=row[field].map(show);
  for (const field of ['files','issues','companions','items']) if (Array.isArray(row[field])) row[field]=row[field].map(file);
  if (typeof row.structureFrom==='string') row.structureFrom=show(row.structureFrom);
  if (name.startsWith('subpack_copy') && typeof row.source==='string') row.source=show(row.source);
  if (object(row.diagnostics)) {
    const diagnostics={...row.diagnostics};
    if (Array.isArray(diagnostics.issues)) diagnostics.issues=diagnostics.issues.map(file);
    if (typeof diagnostics.resource==='string')
      diagnostics.resource=index.address(index.physical(diagnostics.resource))?.resourceId??show(diagnostics.resource);
    row.diagnostics=diagnostics;
  }
  if (object(row.references)) row.references={...row.references};
  for (const target of [row,row.references]) if (object(target) && object(target.binding)) {
    const binding=target.binding;
    target.binding={...binding,...typeof binding.path==='string'?index.address(binding.path):{},
      ...(typeof binding.atlas==='string'?{atlas:show(binding.atlas)}:{})};
  }
  if (name==='resource_references') {
    for (const key of ['users','mappings','issues','dynamic','assembly','dependencies']) {
      const rows=row[key];
      if (Array.isArray(rows)) row[key]=rows.map(v=>{
        const ref=file(v);
        if (!object(ref)) return ref;
        return {...ref,...(Array.isArray(ref.paths)?{paths:ref.paths.map(show)}:{}),
          ...(key==='assembly'?{source:show(ref.source),...(typeof ref.scope==='string'?{scope:show(ref.scope)}:{})}:{})};
      });
    }
  }
  return row;
}

// Keep direct legacy commands and peer contracts intact. Each model call
// resolves again at preflight and execution. The normal policy still reviews
// the exact underlying operation and the normal receipt verifies it.
export function libraryTools(tools:Tool[],projects:ProjectAccess,id:string,workspace=true) {
  async function current(ctx:Invocation) {
    const catalog=await projects.agentIndex(id);
    ctx.assertCurrent();
    const index=library(catalog);
    check(index,'scope_changed');
    return {index,catalog};
  }
  return tools.map((tool):Tool=>{
    const {name}=tool;
    if (!workspace && !Object.hasOwn(projectFields,name)) return tool;
    if (!Object.hasOwn(projectFields,name) && !itemTools.has(name) &&
        !['inspector','diagnostic_summary','resource_list','texture_import','item_create','item_create_preview',
          'script_create','script_preview','script_check','script_configure','project_validate','translation_edit','translation_preview'].includes(name)) return tool;
    const input=async(args:Dict,ctx:Invocation)=>{
      const {index,catalog}=await current(ctx);
      const resolved=resolveInput(index,catalog,name,args);
      if((name==='resource_move'||name==='resource_move_preview')&&Array.isArray(args.moves)){
        const fs=projects.vfs(id);
        resolved.moves=args.moves.map(move=>{
          check(object(move)&&typeof move.path==='string'&&typeof move.destination==='string','bad_args');
          const path=index.resolve(move.path);
          if(move.path.startsWith('/'))check(index.address(path)?.path===move.path,'not_found');
          const destination=fs.resolve(move.destination,true);
          return {path,destination};
        });
      }
      return {args:resolved,index};
    };
    if (tool.access==='read') return {...tool,async run(args,ctx) {
      const resolved=await input(args,ctx);
      const result=await tool.run(resolved.args,ctx);
      return workspace?present(resolved.index,name,result):result;
    }};
    return {...tool,
      async preview(args,ctx) {
        const resolved=await input(args,ctx);
        const plan=await tool.preview(resolved.args,ctx);
        if(workspace&&plan.unchanged){
          const observation=present(resolved.index,name,plan.unchanged);
          check(object(observation),'verification_failed');
          return {...plan,unchanged:observation};
        }
        return plan;
      },
      async run(args,ctx) {
        const resolved=await input(args,ctx);
        const result=await tool.run(resolved.args,ctx);
        return workspace?present(name==='resource_delete'?resolved.index:(await current(ctx)).index,name,result):result;
      },
      ...(tool.receipt?{async receipt(operation,who,args,ctx) {
        // A completed move has removed the original address. Its receipt is
        // fetched by operation ID and verified against the current inventory.
        const resolved=name==='resource_move'?{args,...await current(ctx)}:await input(args,ctx);
        const result=await tool.receipt!(operation,who,resolved.args,ctx);
        return result===undefined || !workspace?result:present(resolved.index,name,result);
      }}:{}),
    };
  });
}
