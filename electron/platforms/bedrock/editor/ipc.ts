import {modes} from '../../../worldgen/terrain';
import { maxImportGroup, maxImportEncoded } from '../bedrock';
import { invalid, session, resourceFile } from '../../../application/ipc/guard';
import type { AssetOffer } from '../bedrock';
import { experimentNames } from '../compatibility/target';
import { packageOutputs } from '../compatibility/report';
import { presets as recipes } from '../compatibility/recipes';
import { presets as entities } from '../entities/schema';
import { itemPresets, armorPieces } from '../items/presets';
import { nativeKinds, featureTypes } from '../native/registry';
import { algorithms } from '../../../texture';
import {
  baseline, bool, dict, eitherText, file, hash, integer, list, MiB, nullable, num,
  one, optional, shape, source, tagged, text, word, type Rule,
} from '../../../application/ipc/guard';

const label = text(255,1);
const name = text(32768);
const attachment = text(96 * MiB);
const motion = ['animation','behaviorAnimation','controller','behaviorController'];
const settings = shape({
  name:label, kind:label, image:optional(attachment), type:label, namespace:optional(label),
  version:label, platform:optional(label), defaultScope:optional(one('common','bedrock','java')),
  experiments:optional(shape(Object.fromEntries(Object.keys(experimentNames).map(id=>[id,optional(bool)])))),
});
const output = eitherText(one(...packageOutputs),shape({
  output:one('behavior','resource','addon'), packId:word,
}));
const original = shape({
  kind:one('item','block','entity','clientEntity','spawnRules','attachable','model','renderController',
    'loot','trade','particle','recipe',...motion),
  source, stem:word, virtualParent:optional(name), displayName:optional(name),
});
const content = shape({
  creationScope:optional(one('common','java','bedrock')),
  kind:one('item','block','entity','recipe','trade','loot','script','particle','model',...nativeKinds,...motion),
  id:name,name,language:one('js','ts'),displayName:optional(name),source:optional(source),
  biomeProject:optional(bool),biomeTag:optional(name),feature:optional(one(...featureTypes)),
  binding:optional(name),processor:optional(name),structureData:optional(attachment),
  structureFrom:optional(shape({path:resourceFile,hash,projection:optional(source),destination:optional(resourceFile)})),
  migratePointLights:optional(name),structureSize:optional(list(integer(1),3,3)),
  generator:optional(one(...modes)),
  dimensionBounds:optional(list(integer(-32_000_000,32_000_000),2,2)),
  itemPreset:optional(one(...itemPresets)),overrideItem:optional(bool),armorPiece:optional(one(...armorPieces)),
  armorKit:optional(bool),entityPreset:optional(one(...entities)),withClient:optional(bool),
  entityFiles:optional(shape({client:optional(source),spawn:optional(source)})),
  entityPart:optional(one('client','spawn')),parentHash:optional(hash),recipe:optional(one(...recipes)),
  recipeExample:optional(bool),virtualParent:optional(name),
});
const appearance = shape({name:word,appearance:source});
const asset = shape({
  virtualFolder:optional(text(256)),treeHash:optional(baseline),
  name:word,batch:optional(name),displayName:optional(name),virtualParent:optional(name),stem:word,
  options:shape({kind:one('texture','model','audio',...motion),folder:name,scale:optional(num),
    algorithm:optional(one(...algorithms)),preview:optional(attachment),loop:optional(bool)}),
  data:attachment,original:optional(attachment),originalSize:optional(shape({width:integer(1),height:integer(1)})),
  importsHash:baseline,replace:optional(shape({path:file,hash:baseline})),
});
const offers=list(shape({input:asset,autoName:bool}),maxImportGroup,1);
const assetBatch:Rule=(value,field)=>{
  offers(value,field);
  // Validate the individual payloads above before comparing their common
  // authority. Replacements and mixtures of unrelated batches never qualify.
  const rows=value as AssetOffer[];
  const first=rows[0].input;
  session(first.batch,field+'.batch');
  let total=0;
  for(const {input}of rows){
    total+=input.data.length+(input.original?.length??0);
    if(input.replace!==undefined||input.batch!==first.batch||input.importsHash!==first.importsHash||
      input.virtualParent!==first.virtualParent||total>maxImportEncoded)invalid(field);
  }
};
const imported:Rule = (v,f)=>
  (typeof v === 'object' && v && Object.hasOwn(v,'appearance') ? appearance : asset)(v,f);

const paths = list(resourceFile);
const files = list(shape({path:resourceFile,hash}));
const hashes = dict(baseline);
const related = {imports:baseline,atlas:baseline,terrain:baseline};
const query = shape({
  paths:list(resourceFile),definition:optional(name),drafts:optional(list(shape({path:resourceFile,text:source}))),
  deleting:optional(bool),review:optional(bool),assembly:optional(bool),
});
const moves = list(shape({path:resourceFile,hash,destination:resourceFile}),30000,1);
const moveBaseline = shape({...related,tree:baseline,review:optional(hash)});
const expected = shape({...related,languages:hashes,attachments:files});
const insert = optional(shape({id:word,side:one('before','after')}));
const rows = list(word);
const renaming = {path:resourceFile,name};
const organization = tagged('op',{
  new:{panel:one('assets','content'),parent:name,name},
  motionName:renaming,displayName:renaming,rename:{id:word,name},move:{id:word,parent:name,insert},
  place:{path:resourceFile,parent:name,insert},placeMany:{paths,parent:name,insert},moveRows:{ids:rows,parent:name,insert},
  removeFolders:{folders:rows},components:{path:resourceFile,order:rows},
  remove:{id:word,deleteFiles:optional(files),expected:optional(expected),review:optional(hash)},
  delete:{folders:optional(rows),deleteFiles:files,expected,review:hash},
});
const organize:Rule=(value,field)=>{
  organization(value,field);
  const change=value as {deleteFiles?:unknown;review?:unknown};
  if(change.deleteFiles&&!change.review)invalid(field+'.review');
};
const binding = shape({
  id:word,expected:baseline,model:optional(name),texture:optional(name),wearableSlot:optional(name),
  geometry:optional(name),animation:optional(shape({
    alias:word,previous:optional(name),clip:nullable(name),trigger:one('reference','always','first','third'),
    hash:optional(hash),
  })),
});
const languagePack = one('bp','rp');
const translation = shape({
  pack:optional(languagePack),hashes,locales:rows,removedLocales:optional(rows),
  cells:list(shape({key:word,locale:word,value:source}),1_000_000),
});
const resourceSave = shape({
  icon:nullable(shape({key:word,path:file,textureHash:hash,atlas:file,atlasHash:baseline,pending:bool})),
  files:list(shape({path:file,hash:baseline,nextHash:baseline})),
});
const scope:Rule = (v,f)=>(typeof v === 'boolean' ? bool : resourceSave)(v,f);

export const projectRules=Object.freeze({
  assetBatch,binding,content,imported,languagePack,moveBaseline,moves,organize,original,
  output,query,scope,settings,translation,
}) satisfies import('../../../application/ipc/project').ProjectRules;
