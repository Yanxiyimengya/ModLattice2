import {strictJson,type Catalog} from '../../../electron/platforms/bedrock/bedrock';
import {failure} from '../../../electron/i18n';
import {geometryPreview} from '../../../electron/platforms/bedrock/native/geometry';

function matches(catalog:Catalog,id:string) {
  return catalog.objects.filter(e=>e.kind==='model' && e.geometry?.includes(id) && !e.issue);
}

// Only the model's actual ancestors participate in cache invalidation.
export function geometryDependencies(catalog?:Catalog,path?:string,id?:string) {
  if (!catalog || !path) return;
  let entry=catalog.objects.find(e=>e.path===path);
  let base=entry?.models?.[id||entry?.id||'']?.base;
  if (!base) return;
  const seen=new Set<string>(),rows:unknown[]=[];
  while (base && !seen.has(base) && seen.size<32) {
    seen.add(base);
    const parents=matches(catalog,base);
    rows.push([base,parents.map(p=>[p.path,p.hash])]);
    if (parents.length!==1) break;
    entry=parents[0];
    base=entry.models?.[base]?.base;
  }
  return rows;
}

export async function previewModelSource(catalog:Catalog,source:string,id:string,read:(path:string)=>Promise<{content:string;hash?:string}>) {
  // Keep modern geometry on the existing worker-only path.
  if (!/"format_version"\s*:\s*"1\.(?:8|10)\.0"/.test(source)) return source;
  const doc=strictJson(source);
  if (Array.isArray(doc['minecraft:geometry'])) return source;
  const geometry=await geometryPreview(doc,id,async base=>{
    const owners=matches(catalog,base);
    if (owners.length!==1) return;
    const disk=await read(owners[0].path);
    if (owners[0].hash && disk.hash!==owners[0].hash) throw failure('studio.reselect');
    return strictJson(disk.content);
  });
  return JSON.stringify({'minecraft:geometry':[geometry]});
}
