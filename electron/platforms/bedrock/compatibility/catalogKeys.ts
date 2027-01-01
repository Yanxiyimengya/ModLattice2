import {context,type TargetLike} from './target';
import catalogs from './catalogKeys.json';

export type SampleCatalog=Exclude<keyof typeof catalogs,'versions'>;
const cached=new Map<string,ReadonlySet<string>>();
const empty:ReadonlySet<string>=new Set();
// These are observed, case-sensitive keys, not engine-enforced enumerations.
// A custom resource pack may add keys or override an existing value.
export function sampleKeys(target:TargetLike|undefined,kind:SampleCatalog):ReadonlySet<string> {
  if (!target) return empty;
  const ctx=context(target),index=catalogs.versions.indexOf(ctx.version);
  if (ctx.platform!=='bedrock' || index<0) return empty;
  const key=kind+'/'+index;
  const known=cached.get(key);
  if (known) return known;
  const result=new Set<string>();
  for (const [mask,keys] of Object.entries(catalogs[kind]))
    if (mask.split(',').includes(String(index))) for (const id of keys) result.add(id);
  cached.set(key,result);
  return result;
}
export const keyVersions=(kind:SampleCatalog,key:string)=>
  catalogs.versions.filter(v=>sampleKeys(v,kind).has(key));

// Extensionless references prefer local files, including TGA overrides of a
// stock PNG. Never use a built-in to mask an invalid local file.
export function atlasImages(target:TargetLike|undefined,local:(file:string)=>boolean) {
  const stock=sampleKeys(target,'texturePath');
  const has=(file:string)=>local(file) || stock.has(file) &&
    (!file.endsWith('.png') || !local(file.slice(0,-4)+'.tga'));
  return {has,stock};
}
