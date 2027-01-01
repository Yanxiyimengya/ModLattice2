import {sprite} from './sprite';
import type { ProjectInfo } from '../../../api';
import type { NativeProject } from '../../../application/nativeProject';
import { sharedPreset, validModId } from '../../../application/itemTargets';
import { failure } from '../../../i18n';
import { encodeText, projectFile } from '../../../files';
import { contentChanges } from '../assets';
import { patch, documentJson, type Catalog, type CreateInput } from '../bedrock';
import { validateDocument } from '../compatibility/write';
import { newItemIcon } from '../references/atlas';

export async function createSharedItem(owner:NativeProject|undefined,info:ProjectInfo,input:CreateInput,catalog:Catalog) {
  const {bp,rp,world}=catalog.roots;
  const {id,itemPreset='plain'}=input;
  if(!owner || world || bp===undefined || rp===undefined || input.kind!=='item' || input.creationScope==='bedrock' ||
    !sharedPreset(itemPreset) ||
    input.source!==undefined || input.overrideItem || input.armorKit)throw failure('errors.contentType');
  const namespace=owner.store.snapshot.manifest.namespace;
  if(!validModId(namespace)||!id.startsWith(namespace+':'))throw failure('studio.sharedNamespace');
  const stem=id.slice(namespace.length+1);
  const {relative,changes}=await contentChanges(info,{
    kind:'item',id,itemPreset,name:input.name,language:'js',virtualParent:input.virtualParent
  },catalog,true);
  const texture='textures/items/'+stem;
  const icon=await newItemIcon(info.path,catalog,texture,sprite(id),true);
  const itemFile=await projectFile(info.path,relative,'plan');
  const item=changes.find(c=>c.file===itemFile);
  if(!item?.data)throw failure('errors.contentType');
  const text=patch(item.data.toString('utf8'),['minecraft:item','components','minecraft:icon'],icon.key);
  validateDocument('item',documentJson(relative,text),info,undefined,catalog.behaviorEngine);
  item.data=encodeText(relative,text);
  changes.push(...icon.changes);
  await owner.submit(changes,undefined,[relative,rp+texture+'.png'],input.creationScope);
  return relative;
}
