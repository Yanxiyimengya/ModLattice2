import type { Desktop } from '../api';
import type { ProjectVfs } from './filesystem';
import { failure } from '../i18n';

type Files = Pick<Desktop,'readDocument'|'saveDocument'|'readPixels'|'savePixels'|'saveScripts'|
  'reviewMove'|'moveAssets'|'references'|'registerTerrain'|'registerIcon'|'changeAsset'|
  'originalAsset'|'copySubpack'|'organize'|'createContent'>;

// The adapter still owns validation, dependency planning and the atomic commit.
// Translate only typed address fields, never arbitrary text, keys or identifiers.
export function bindFiles(service:Files, index:(id:string)=>ProjectVfs):Files {
  function resolve(id:string,path:string,create=false){
    return path.startsWith('/')?index(id).resolve(path,create):path;
  }
  const moves=(id:string,rows:Parameters<Files['moveAssets']>[1])=>rows.map(row=>({...row,
    path:resolve(id,row.path),destination:resolve(id,row.destination,true)}));
  return {
    async createContent(id,input){
      const copy=input.structureFrom;
      if(!copy)return service.createContent(id,input);
      return service.createContent(id,{...input,structureFrom:{...copy,path:resolve(id,copy.path),
        destination:copy.destination===undefined?undefined:resolve(id,copy.destination,true)}});
    },
    async readDocument(id,path){
      const alias=resolve(id,path);
      const disk=await service.readDocument(id,alias);
      if(!path.startsWith('/')||disk.kind!=='text')return disk;
      const fs=index(id);
      if(fs.path(alias)!==path)throw failure('errors.conflict');
      return {...disk,content:fs.text(path,disk.content,'read')};
    },
    async readPixels(id,path){return service.readPixels(id,resolve(id,path));},
    async savePixels(id,path,hash,rgba){return service.savePixels(id,resolve(id,path),hash,rgba);},
    async saveDocument(id,path,text,hash,scope){
      const alias=resolve(id,path,hash===null);
      const raw=index(id).text(path,text,'write');
      const saved=await service.saveDocument(id,alias,raw,hash,scope);
      if(saved.status!=='saved'||!path.startsWith('/'))return saved;
      const content=index(id).text(path,saved.content??raw,'read');
      return {...saved,content};
    },
    async saveScripts(id,files){
      return service.saveScripts(id,files.map(f=>({...f,path:resolve(id,f.path)})));
    },
    async organize(id,change,baseline){
      if('path' in change)change={...change,path:resolve(id,change.path)};
      if(change.op==='placeMany')change={...change,paths:change.paths.map(p=>resolve(id,p))};
      if((change.op==='delete'||change.op==='remove')&&change.deleteFiles){
        const file=<T extends {path:string}>(row:T)=>({...row,path:resolve(id,row.path)});
        change={...change,deleteFiles:change.deleteFiles.map(file)};
        if(change.expected)change={...change,expected:{...change.expected,attachments:change.expected.attachments.map(file)}};
      }
      return service.organize(id,change,baseline);
    },
    async changeAsset(id,path,hash,dest,...args){
      return service.changeAsset(id,resolve(id,path),hash,dest===null?null:resolve(id,dest,true),...args);
    },
    async originalAsset(id,path,hash){return service.originalAsset(id,resolve(id,path),hash);},
    async copySubpack(id,folder,path,...args){return service.copySubpack(id,folder,resolve(id,path),...args);},
    async registerIcon(id,path,...args){return service.registerIcon(id,resolve(id,path),...args);},
    async registerTerrain(id,path,...args){return service.registerTerrain(id,resolve(id,path),...args);},
    async reviewMove(id,rows,baseline){return service.reviewMove(id,moves(id,rows),baseline);},
    async moveAssets(id,rows,baseline){return service.moveAssets(id,moves(id,rows),baseline);},
    async references(id,query){
      const fs=index(id);
      const result=await service.references(id,{...query,paths:query.paths.map(p=>resolve(id,p)),
        drafts:query.drafts?.map(d=>{
          const path=resolve(id,d.path);
          return {path,text:fs.text(fs.path(path)??path,d.text,'write')};
        })});
      if(!query.paths.some(p=>p.startsWith('/')))return result;
      const address=(p:string)=>fs.path(p)??p;
      const point=<T extends {path:string}>(row:T)=>({...row,path:address(row.path)});
      return {...result,
        users:result.users.map(row=>({...point(row),ownerPath:row.ownerPath&&address(row.ownerPath),
          target:point(row.target),via:row.via.map(point)})),
        mappings:result.mappings.map(row=>({...point(row),target:point(row.target)})),
        issues:result.issues.map(point),dynamic:result.dynamic.map(point),
        dependencies:result.dependencies.map(row=>({...row,use:point(row.use),definitions:row.definitions.map(point)}))};
    },
  };
}
