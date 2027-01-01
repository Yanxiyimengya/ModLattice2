import {blockSprite} from '../resources/blockSprite';
import {blockName,blockAliases} from '../../../electron/platforms/bedrock/compatibility/blockNames';
import {biomeName} from '../../../electron/i18n/biomeNames';
import {useLoot} from '../loot/editor';
import type { Library } from '../../../electron/platforms/bedrock/loot/resources';
import { makeProvider, type Choice } from '../resources/selection';
import {plugin,type Catalog} from '../../../electron/platforms/bedrock/bedrock';
import {identifiers} from '../../../electron/platforms/bedrock/native/identifiers';
import type {Registry} from '../../../electron/platforms/bedrock/references/graph';
import {icons} from '../libraryTree';
import {sampleKeys} from '../../../electron/platforms/bedrock/compatibility/catalogKeys';
import {vanillaNames} from '../../../electron/platforms/bedrock/compatibility/vanilla';
import {canInherit} from '../../../electron/platforms/bedrock/native/cameraChecks';
import {biomeTags,biomeTypes} from '../../../electron/platforms/bedrock/compatibility/biomeFilters';
import {replacementDimensions,replacementTargets} from '../../../electron/platforms/bedrock/native/biomeReplacement';
import {builtInShapes} from '../../../electron/platforms/bedrock/native/voxel';
import {locale,t} from '../../../electron/i18n';

// Capture the workbench injection in setup, never in a computed callback.
export function useNativePicker() {
  const inventory=useLoot();
  return (catalog:Catalog,type:Registry,exclude?:string,mode?:'fixed'|'rotate'|'replacement')=>{
    const needsLibrary=!mode && ['item','block','entity','stack','trade','loot'].includes(type);
    if (needsLibrary) inventory.ensureResources();
    return nativePicker(catalog,type,exclude,mode,needsLibrary ? inventory.external.value : undefined);
  };
}

export function nativePicker(catalog:Catalog,type:Registry,exclude?:string,mode?:'fixed'|'rotate'|'replacement',external?:Library) {
  const multi=mode==='fixed'||mode==='rotate'?mode:undefined;
  const rows=catalog.objects.filter(e=>mode!=='replacement' && !e.issue && e.path!==exclude && (!multi ||
    e.blockStates?.some(s=>s.name==='minecraft:multi_block_part') &&
    (multi==='fixed'||e.blockStates.some(s=>s.name==='minecraft:cardinal_direction')))).flatMap(entry=>
    identifiers(catalog,entry,type).map(id=>({id,path:entry.path,name:id,type:plugin(entry.kind).label,icon:icons[entry.kind]})));
  if (type==='icon') for(const [id,path] of Object.entries(catalog.icons))
    rows.push({id,path,name:id,type:t('kind.texture'),icon:icons.texture});
  if (type==='render') rows.push({id:'controller.render.default',name:'controller.render.default',path:'',type:'Minecraft',icon:icons.controller});
  if (type==='locale') {
    for (const id of catalog.languages.locales) if (catalog.languages.hashes[id])
      rows.push({id,path:(catalog.roots.rp??'')+'texts/'+id+'.lang',name:id,type:'.lang',icon:icons.languageNames});
    for (const id of sampleKeys(catalog.target,type))
      rows.push({id,path:'',name:id,type:'Minecraft',icon:icons.languageNames});
  }
  if (type==='voxelShape') for (const id of builtInShapes)
    rows.push({id,path:'',name:id,type:'Minecraft',icon:icons.voxelShape});
  if (type==='biomeType' && catalog.target) for (const id of biomeTypes(catalog.target))
    rows.push({id,path:'',name:id,type:t('native.biomeType'),icon:icons.biome});
  if (type==='biomeTag') {
    const tags=new Set(catalog.objects.filter(e=>e.kind==='biome' && !e.issue).flatMap(e=>e.biomeTags??[]));
    for (const id of tags) rows.push({id,path:'',name:id,type:t('native.tagLabel'),icon:icons.biome});
    if (catalog.target) for (const id of biomeTags(catalog.target).keys())
      rows.push({id,path:'',name:id,type:'Minecraft',icon:icons.biome});
  }
  if (type==='terrain') {
    const local=new Set([...Object.keys(catalog.terrain??{}),...Object.keys(catalog.terrainVariants??{})]);
    for (const id of local) rows.push({id,path:(catalog.roots.rp??'')+'textures/terrain_texture.json',name:id,type:t('kind.texture'),icon:icons.texture});
    for (const id of sampleKeys(catalog.target,'terrain'))
      rows.push({id,path:'',name:id,type:'Minecraft',icon:icons.texture});
  }
  if (type==='sound'||type==='blockSound'||type==='namedSound'||type==='musicDefinitions') {
    for (const id of sampleKeys(catalog.target,type))
      rows.push({id,path:'',name:id,type:'Minecraft',icon:icons[type==='sound'?'soundDefinitions':type==='namedSound'||type==='blockSound'?'soundEvents':type]});
  }
  const kind=type==='stack'?'item':type;
  if (mode==='replacement' && catalog.target) {
    for (const dim of replacementDimensions) for (const id of replacementTargets(catalog.target,dim))
      rows.push({id:'minecraft:'+id,path:'',name:biomeName(id),type:t(dim==='minecraft:nether'?'native.voidNether':'native.voidOverworld'),icon:icons.biome});
  } else if (!mode && catalog.target && (kind==='block'||kind==='item'||kind==='biome'||kind==='entity'||kind==='camera')) {
    for (const id of vanillaNames(catalog.target,kind)) if (kind!=='camera'||canInherit(id))
      rows.push({id,path:'',name:kind==='biome'?biomeName(id):id,type:'Minecraft',icon:icons[kind]});
  }
  const entries=new Map(catalog.objects.map(e=>[e.path,e]));
  const blocks=type==='stack' && catalog.target?vanillaNames(catalog.target,'block'):undefined;
  const sprites=new Map(external?.assets.filter(a=>a.origin==='vanilla' && a.kind==='item').map(a=>[a.id,a]));
  const options:(Choice & {path:string})[]=rows.map(row=>{
    const keys=new Set([row.path]);
    if (type==='uiScreen') keys.add('ui/'+row.id+'.json');
    if (type==='structure') keys.add(row.id.replace(':','/'));
    if (type==='texture'||type==='audio') keys.add(row.id.replace(/\.(png|tga|ogg|wav)$/i,''));
    const entry=entries.get(row.path);
    const resourceKind=type==='stack' ? (entry?.kind??(blocks?.has(row.id)?'block':'item')) : type;
    const project=!!row.path || (type==='biomeTag' && row.type!== 'Minecraft');
    const vanillaBlock=!project && resourceKind==='block' && row.id.startsWith('minecraft:');
    const image=vanillaBlock ? blockSprite(sprites,row.id) : !project && kind==='item' ? sprites.get(row.id) : undefined;
    const translated=vanillaBlock && catalog.target ? blockName(catalog.target,row.id) : undefined;
    const keywords=vanillaBlock && catalog.target ? blockAliases(catalog.target,row.id).aliases : entry?.searchNames;
    // A file can define many selectable IDs. Keep each subresource distinguishable.
    const label=entry?.editorName || entry?.gameName;
    const name=label && (entry?.id===row.id || !entry?.id || entry?.nativeIds?.includes(row.id)) ?
      (entry?.nativeIds?.length??0)>1 ? label+' / '+row.id : label : translated ? (locale()==='zh-CN'?translated.zh:translated.en) : row.name;
    return {...row,name,kind:resourceKind,keywords,aliases:[...keys],origin:project?'project':'vanilla',
      thumbnail:image?.image,baked:image?.baked,
      tags:entry?.itemTags,preview:type==='terrain'?catalog.terrain?.[row.id]:
        ['item','block','icon','texture','model','entity'].includes(resourceKind) ? row.path : undefined};
  });
  if (!mode && external) {
    for(const a of external.assets) {
      const source=a.sourceKind??a.kind;
      if(a.origin!=='dependency'||(type==='stack'?a.kind!=='item':type!==source))continue;
      options.push({id:a.id,name:a.id,path:'',kind:source,type:plugin(source).label,origin:a.origin,pack:a.pack,
        packName:a.packName,thumbnail:a.image,tags:a.itemTags,icon:icons[source]});
    }
    if (type==='entity') for(const e of external.entities??[])
      options.push({...e,name:e.id,path:'',kind:type,type:plugin('entity').label,origin:'dependency',icon:icons.entity});
  }
  const provider=makeProvider(options);
  return {provider,count:options.length,exact:provider.exact};
}
