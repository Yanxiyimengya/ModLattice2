import {documentJson} from '../bedrock';
import {validateBlocks} from '../blocks/package';
import type {PackWarnings} from '../compatibility/report';
import type {Target} from '../compatibility/target';
import {msg} from '../../../i18n';
import {PackReferences} from '../references/export';
import type {ReferenceGraph} from '../references/graph';
import {graphFindings} from './graph';
import {variantRoot,type subpackInventory} from './subpacks';
import {validateLanguageFiles} from './languageFiles';
import {validateTextureLayers} from './textureLayers';

type Files=Record<string,Uint8Array>;
type Resource={files:Files;subpacks:ReturnType<typeof subpackInventory>;sets:Map<string,unknown>};

// Check one selectable layer at a time. Only references to the same relative
// file are shadowed. The serialized archive always keeps the original folders.
export async function validateSubpacks(root:string,rp:string,resource:Resource,base:ReferenceGraph,
  behavior:{files:Files;icons:Set<string>}|undefined,target:Target,warnings:PackWarnings) {
  const folders=new Map<string,Map<string,Uint8Array>>();
  const shared:Files=Object.create(null);
  for (const [name,bytes] of Object.entries(resource.files)) {
    const match=/^subpacks\/([^/]+)\/(.+)$/.exec(name);
    if (!match) {shared[name]=bytes;continue;}
    const rows=folders.get(match[1])??new Map<string,Uint8Array>();
    rows.set(match[2],bytes);
    folders.set(match[1],rows);
  }
  for (const {folder,declared,files:count} of resource.subpacks) {
    if (!declared || !count) continue;
    const rows=folders.get(folder);
    if (!rows?.size) continue;
    const prefix=variantRoot(rp,folder);
    const files:Files=Object.assign(Object.create(null),shared);
    const sets=new Map<string,unknown>();
    for (const [name,bytes] of rows) {
      files[name]=bytes;
      if (/^textures\/.+\.texture_set\.json$/i.test(name))
        sets.set(name,documentJson(name,Buffer.from(bytes).toString('utf8'))?.['minecraft:texture_set']);
    }
    // A variant can replace only one image, keeping its definition in the RP.
    for (const [name,body] of resource.sets) if (!sets.has(name)) {
      const parent=name.slice(0,name.lastIndexOf('/')+1);
      if (Object.values(body??{}).some(v=>typeof v==='string' && [v,v+'.png',v+'.tga'].some(s=>rows.has(parent+s))))
        sets.set(name,body);
    }
    if ([...rows.keys()].some(k=>k.startsWith('texts/'))) validateLanguageFiles(files,prefix,target,warnings,{base:rp,overrides:rows});
    validateTextureLayers(prefix,sets,files,warnings,(name)=>rows.has(name)?prefix+name:rp+name);
    const graph=base.forVariant(folder);
    const findings=graphFindings(graph,f=>{
      if (f.path.startsWith(prefix)) warnings.add({...f,code:'subpack'});
    });
    for (const f of findings) if (f.level==='error' && f.path.startsWith(prefix)) warnings.block({...f,code:'subpack'});
    for (const facts of base.variants.get(folder)?.values()??[]) for (const d of facts.definitions) {
      if (['model','particle','animation','controller'].includes(d.type) && graph.resolve(d.type,d.id).length>1)
        warnings.block({path:d.path,field:d.field,code:'subpack',message:msg('errors.duplicateId',{id:d.id})});
    }
    if (!behavior) continue;
    const diagnostic=prefix+rows.keys().next().value;
    try {
      if ([...rows.keys()].some(k=>/^(?:textures|models)\//.test(k))) validateBlocks(behavior.files,files,target);
      const refs=new PackReferences({rp},graph,base.variants.get(folder)??new Map());
      await refs.validate(root,files,behavior.icons);
    } catch (error) {warnings.capture(diagnostic,error,'subpack');}
  }
}
