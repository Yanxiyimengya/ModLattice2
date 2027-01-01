import { read as readField } from '../../../serialization/values';
import {patch,strictJson} from '../bedrock';
import {failure} from '../../../i18n';
import {packVersion,releaseVector,validUUID,type PackIdentity} from './manifest';

export type PackEdit={action:'setVersion';version:string}|{action:'syncDependency'};
export function manifestRole(path:string,roots:{bp?:string;rp?:string;world?:boolean}) {
  if (roots.world) return;
  return (['bp','rp'] as const).find(side=>roots[side]!==undefined && path===roots[side]+'manifest.json');
}
export function linkedPack(doc:unknown,peer?:PackIdentity) {
  const dependencies=readField(doc,'dependencies'), uuid=readField(doc,'header','uuid');
  if (!peer?.id || !peer.version || !Array.isArray(dependencies) || !validUUID(uuid) || uuid.toLowerCase()===peer.id) return;
  const indexes=dependencies.flatMap((d:unknown,index:number)=>{
    const id=readField(d,'uuid');
    return validUUID(id) && id.toLowerCase()===peer.id && readField(d,'module_name')===undefined?[index]:[];
  });
  if (indexes.length!==1) return;
  const index=indexes[0],current=packVersion(readField(doc,'dependencies',index,'version'));
  return {index,current,version:peer.version,path:peer.path,matched:current===peer.version};
}

// Leave module versions and the minimum engine independent of the pack release.
// A link can only adjust the version of an existing local header dependency.
export function planPackEdit(doc:unknown,edit:PackEdit,peer?:PackIdentity) {
  if (readField(doc,'format_version')!==2 || !validUUID(readField(doc,'header','uuid'))) throw failure('native.invalidPackEdit');
  const format=(old:unknown,version:string)=>typeof old==='string'?version:releaseVector(version)??version;
  if (edit.action==='setVersion' && typeof edit.version==='string' && edit.version.length<=80 &&
      packVersion(edit.version) && edit.version!==packVersion(readField(doc,'header','version'))) {
    return {keys:['header','version'],value:format(readField(doc,'header','version'),edit.version),change:{action:edit.action,version:edit.version}};
  }
  const link=linkedPack(doc,peer);
  if (edit.action!=='syncDependency' || !link || link.matched || link.version.length>80) throw failure('native.invalidPackEdit');
  return {keys:['dependencies',link.index,'version'],value:format(readField(doc,'dependencies',link.index,'version'),link.version),
    change:{action:edit.action,version:link.version,index:link.index,peer:link.path}};
}
export function patchPack(source:string,edit:PackEdit,peer?:PackIdentity) {
  const plan=planPackEdit(strictJson(source),edit,peer);
  return patch(source,plan.keys,plan.value);
}

type VersionChange={action:'setVersion';version:string}|{action:'syncDependency';version:string;index:number;peer:string};
export function packChange(before:string,after:string,peer?:PackIdentity):VersionChange|undefined {
  const normalize=(v:string)=>v.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const prev=normalize(before),next=normalize(after);
  if (prev===next) return;
  try {
    const doc=strictJson(prev),version=packVersion(strictJson(next)?.header?.version);
    const action:PackEdit=version && version!==packVersion(doc?.header?.version)?{action:'setVersion',version}:{action:'syncDependency'};
    const plan=planPackEdit(doc,action,peer);
    if (normalize(patch(prev,plan.keys,plan.value))===next) return plan.change;
  } catch {return;}
}
