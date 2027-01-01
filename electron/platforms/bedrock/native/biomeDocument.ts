import {findNodeAtLocation,parseTree} from 'jsonc-parser';
import {documentJson,patch,strictJson} from '../bedrock';
import {failure} from '../../../i18n';

export const sides=['biome','clientBiome'] as const;
export type Side=typeof sides[number];
export type BiomeFiles=Partial<Record<Side,string>>;
export interface BiomeAsset extends BiomeFiles {source:string;primary:string;hash?:string;conflicting?:boolean}
export const biomeRoot=(side:Side)=>side==='biome'?'minecraft:biome':'minecraft:client_biome';
export const biomeSource=(p:string)=>/^Sources\/[a-z0-9_.-]+\.mlbiome\.json$/i.test(p);
const key=(side:Side)=>[biomeRoot(side),'description','identifier'];
function check(value:unknown):asserts value{if(!value)throw failure('errors.invalidJson');}

// Keep the two native objects as separate namespaces. Splice the raw JSON
// instead of serializing parsed numbers or unknown payloads during migration.
export function mergeBiome(outputs:BiomeFiles,texts:BiomeFiles){
  const fields:string[]=[];
  let identifier:string|undefined;
  for(const side of sides){
    const path=outputs[side],text=texts[side];
    if(!path&&!text)continue;
    check(path&&text);
    const id=documentJson(path,text)?.[biomeRoot(side)]?.description?.identifier;
    check(typeof id==='string'&&id&&(!identifier||identifier===id));
    identifier=id;
    const part=patch(text,key(side),undefined,path).trim();
    fields.push('  "'+side+'": '+part.replaceAll('\n','\n  '));
  }
  check(identifier);
  return '{\n  "modlattice_biome": 1,\n  "identifier": '+JSON.stringify(identifier)+',\n  "outputs": '+JSON.stringify(outputs)+',\n'+fields.join(',\n')+'\n}\n';
}
export function splitBiome(text:string,language=false){
  const doc=strictJson(text);
  check(doc?.modlattice_biome===1&&typeof doc.identifier==='string'&&doc.identifier&&doc.outputs&&
    Object.keys(doc.outputs).every(k=>k==='biome'||k==='clientBiome'));
  const tree=parseTree(text.replace(/^\uFEFF/,'')),texts:BiomeFiles={};
  for(const side of sides){
    const output=doc.outputs[side];
    if(output===undefined&&doc[side]===undefined)continue;
    const node=tree&&findNodeAtLocation(tree,[side]);
    check(node?.type==='object'&&typeof output==='string'&&output&&doc[side]?.[biomeRoot(side)]?.description&&
      !Object.hasOwn(doc[side][biomeRoot(side)].description,'identifier'));
    const part=text.replace(/^\uFEFF/,'').slice(node.offset,node.offset+node.length).replaceAll('\n  ','\n');
    if(language){
      // Preserve source line/column positions outside the injected identifier.
      const desc=findNodeAtLocation(node,[biomeRoot(side),'description']);
      check(desc?.type==='object');
      const src=text.replace(/^\uFEFF/,''),at=desc.offset+1;
      texts[side]=src.slice(0,node.offset).replace(/[^\n\r]/g,' ')+src.slice(node.offset,at)+
        '"identifier":'+JSON.stringify(doc.identifier)+(desc.children?.length?',':'')+src.slice(at,node.offset+node.length);
    }else texts[side]=patch(part,key(side),doc.identifier,output)+'\n';
  }
  check(texts.biome||texts.clientBiome);
  return {texts,outputs:doc.outputs as BiomeFiles,id:doc.identifier as string};
}
export function biomeDrafts(path:string,text:string){
  if(!text.includes('"modlattice_biome"'))return [{path,text}];
  try{
    const {outputs,texts}=splitBiome(text);
    if((outputs.biome??outputs.clientBiome)!==path)return [{path,text}];
    return sides.flatMap(k=>outputs[k]?[{path:outputs[k]!,text:texts[k]!}]:[]);
  }catch{return [{path,text}];}
}
