import {findNodeAtLocation,getNodeValue,type Node} from 'jsonc-parser';
import type {TextDocument} from 'vscode-languageserver-textdocument';
import type {Range} from '../../../language/protocol';
import {scan} from '../references/scan';
import type {Definition,Registry,Use} from '../references/graph';
import {classifyNative,isNative,type NativeKind,type Pack} from '../native/registry';
import {nativeLinks,spawnFilters} from '../native/links';

type NativeRegistry=NativeKind|'biomeTag'|'biomeType'|'uiControl'|'uiVariable'|'sound'|'loot'|'locale'|'bpLocale'|'namedSound'|'blockSound';
type LinkKind=NativeRegistry|'trade item'|'block'|'entity'|'texture file'|'terrain texture'|'item icon';
export interface NativeSymbol {
  kind:LinkKind;
  name:string;
  range:Range;
  definition:boolean;
  native:true;
  fileOnly?:boolean;
  companion?:boolean;
  command?:boolean;
  style?:'poolPath'|'uiPath'|'relativeImage'|'lootCommand';
}

// Command spans refer to UTF-16 positions in the decoded JSON value. Translate
// them to the original spelling without replacing unrelated command arguments.
function boundary(raw:string,n:number) {
  if (!raw.includes('\\')) return n;
  let offset=0;
  while(n-->0 && offset<raw.length)
    offset+=raw[offset]!=='\\'?1:raw[offset+1]==='u'?6:2;
  return offset;
}
function category(type:Registry,fromNative:boolean):LinkKind|undefined {
  if (isNative(type) || type==='biomeTag' || type==='biomeType' || type==='uiControl' || type==='uiVariable' || type==='sound' || type==='loot' || type==='locale' || type==='bpLocale' || type==='namedSound' || type==='blockSound') return type;
  if (!fromNative) return;
  if (type==='entity'||type==='block') return type;
  if (type==='item'||type==='stack') return 'trade item';
  if (type==='texture') return 'texture file';
  if (type==='terrain') return 'terrain texture';
  if (type==='icon') return 'item icon';
}

// File identities (functions, templates and UI paths) have no identifier token.
// Definitions point to the beginning of the file. No rename is offered there.
export function nativeSymbols(relative:string,side:Pack,doc:TextDocument,tree?:Node) {
  const output:NativeSymbol[]=[];
  const owner=classifyNative(relative,side);
  const source=doc.getText(),bom=Number(source.startsWith('\uFEFF'));
  const spawn=side==='bp' && relative.startsWith('spawn_rules/');
  if (!owner && !spawn && !/^texts\/(?:languages\.json|[a-z]{2,3}_[A-Z]{2}\.lang)$/.test(relative) && !/^loot_tables\//.test(relative) &&
    !(side==='bp' && /"(?:commands?|on_entry|on_exit|timeline|queue_command|run_command|culling|culling_shape|minecraft:collision_box|minecraft:sound)"/.test(source))) return output;
  const json=tree && getNodeValue(tree);
  const facts=scan(relative,{[side]:''},source,json);
  if (facts.issue) return output;
  const range=(a:number,b:number)=>({start:doc.positionAt(a),end:doc.positionAt(b)});
  const add=(point:Definition|Use,definition:boolean)=>{
    const kind=point.type==='biome' && point.field.at(-1)==='value'?'biomeType':category(point.type,!!owner && !definition);
    if (!kind) return;
    const row:NativeSymbol={kind,name:point.id,definition,native:true,range:range(bom,bom)};
    if (!definition && 'companion' in point && point.companion) row.companion=true;
    if (!point.field.length) {
      if (definition) row.fileOnly=true;
      else if (point.span && owner==='function') {
        row.range=range(bom+point.span[0],bom+point.span[1]);
        row.command=true;
        if (kind==='loot') row.style='lootCommand';
      } else return;
    } else {
      const value=tree && findNodeAtLocation(tree,point.field);
      const token=point.key?value?.parent?.children?.[0]:value;
      if (token?.type!=='string' || token.length<2) return;
      const start=token.offset+1,raw=source.slice(start,token.offset+token.length-1);
      let left=0,right=raw.length;
      if (point.span) {
        if (!('value' in point) || token.value.slice(...point.span)!==point.value) return;
        left=boundary(raw,point.span[0]);
        right=boundary(raw,point.span[1]);
        if (kind==='loot') row.style='lootCommand';
      } else if (kind==='uiControl' && point.key) {
        const at=token.value.indexOf('@');
        if (at>=0) {
          if (definition) right=boundary(raw,at);
          else left=boundary(raw,at+1);
        }
      } else if (kind==='structure' && owner==='templatePool' && !token.value.includes(':')) row.style='poolPath';
      else if (kind==='uiScreen' && owner==='uiDefs') row.style='uiPath';
      else if (kind==='texture file') {
        if (owner==='textureSet') row.style='relativeImage';
        if ('value' in point) row.name=point.value;
      }
      row.range=range(start+left,start+right);
    }
    output.push(row);
  };
  // A client biome's identifier is also the link back to its BP definition.
  for (const use of facts.uses) if (!use.inactive) add(use,false);
  for (const def of facts.definitions) add(def,true);
  for (const tag of facts.memberships??[]) add(tag,true);
  if (spawn && tree && source.includes('""')) for (const link of spawnFilters(json,true))
    if (!link.id) add({...link,path:relative,value:''},false);
  if (owner && tree && source.includes('""')) {
    // Incomplete editor fields can offer candidates. Empty IDs never become
    // dependencies in the committed project graph.
    for (const link of nativeLinks(owner,json,relative,true))
      if (link.id==='') add({...link,path:relative,value:''},false);
  }
  return output;
}
export function nativeSpelling(style:NativeSymbol['style'],id:string) {
  switch(style) {
    case 'uiPath': return 'ui/'+id+'.json';
    case 'poolPath': return id.replace(':','/');
    case 'lootCommand': return id.replace(/^loot_tables\//,'').replace(/\.json$/,'');
    default:return id;
  }
}
