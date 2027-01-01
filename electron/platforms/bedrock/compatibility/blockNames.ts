import {groups,blockSynonyms} from '../../../i18n/scene';
import data from './vanillaLabels.json';
import {context,versionNumber,type TargetLike} from './target';

// Seeds use the world block identifiers, independently of atlas and inventory keys.
const separateLeaves=(version:string)=>versionNumber(version)>=versionNumber('1.20.70');
export const grassSurface=(version:string)=>separateLeaves(version)?'minecraft:grass_block':'minecraft:grass';
export function leafBlock(version:string,species:string){
  if(!separateLeaves(version)){
    if(['oak','spruce','birch','jungle'].includes(species))return {name:'minecraft:leaves',states:{old_leaf_type:species}};
    if(['acacia','dark_oak'].includes(species))return {name:'minecraft:leaves2',states:{new_leaf_type:species}};
  }
  return 'minecraft:'+species+'_leaves';
}
const tables=new Map<string,Map<string,string[]>>();
export function blockName(target:TargetLike,id:string){
  if(!id.startsWith('minecraft:'))return;
  const {version}=context(target);
  let table=tables.get(version);
  if(!table){
    table=new Map((data.profiles[version as keyof typeof data.profiles]??[]).map(n=>[data.names[n][0],data.names[n]]));
    tables.set(version,table);
  }
  const row=table.get(id.slice(10));
  if(!row)return;
  const [,key,zh,en]=row;
  return {key,zh,en};
}
export function blockAliases(target:TargetLike,id:string){
  const label=blockName(target,id);
  const tags=groups.filter(([r])=>r.test(id)).map(([,s])=>s);
  return {tags,aliases:[id.slice(10).replaceAll('_',' '),...tags,...(label?[label.zh,label.en,label.key,...blockSynonyms(label.zh)]:[])]};
}
