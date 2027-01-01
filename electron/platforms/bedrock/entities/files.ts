import {client,root,spawn,vanillaIdentifier,clientDocument,spawnDocument,type SideFile} from './schema';
import {documentJson,validId,pretty,type Catalog,type CreateInput} from '../bedrock';
import {validateDocument} from '../compatibility/write';
import {projectFile,encodeText} from '../../../files';
import {failure} from '../../../i18n';
import type {ProjectInfo} from '../../../api';
import type {Change} from '../../../changes';

export async function addEntityPart(project:ProjectInfo,catalog:Catalog,input:CreateInput,part:SideFile,changes:Change[],preview=false){
  if(input.kind!=='entity'||(!validId(input.id)&&!vanillaIdentifier(input.id))||!['client','spawn'].includes(part))throw failure('errors.identifier');
  const rp=part==='client',dir=rp?catalog.roots.rp:catalog.roots.bp;
  if(dir===undefined)throw failure(rp?'errors.noResources':'errors.noBehavior');
  const matches=catalog.objects.filter(e=>e.kind==='entity'&&e.id===input.id);
  if(input.entityPart && (matches.length!==1||matches[0].hash!==input.parentHash))throw failure('documents.changed');
  if(catalog.objects.some(o=>o.entityPart?.kind===part&&o.entityPart.id===input.id))throw failure('errors.idTaken');
  const name=input.id.replace(':','_');
  const path=dir+(rp?'entity/'+name+'.entity.json':'spawn_rules/'+name+'.json');
  const text=input.entityFiles?.[part]??pretty(rp?clientDocument(input.id):spawnDocument(input.id));
  const value=documentJson(path,text);
  if(value?.[rp?client:spawn]?.description?.identifier!==input.id || value?.[root] || value?.[rp?spawn:client])throw failure('mob.pair');
  validateDocument('appearance',value,project);
  changes.push({file:await projectFile(project.path,path,preview?'plan':true),hash:null,data:encodeText(path,text)});
  return path;
}
