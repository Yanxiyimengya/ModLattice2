import registry from './entityKeys.json';
import {versionNumber,type Context} from './target';

// No nearest-version fallback. An incomplete catalog cannot prove absence.
const sampleOnly:Record<string,string[]>=registry.sampleOnly;
const snapshots=new Map<string,{keys:Set<string>;patterns:RegExp[];sampleOnly:string[]}>();
for(const [version,formats] of Object.entries(registry.formats)){
  const keys=new Set<string>();
  for(const [format,set] of Object.entries(formats)){
    for(const key of registry.additions[set as keyof typeof registry.additions]??[])keys.add('minecraft:'+key);
    const patterns=Object.entries(registry.patterns).flatMap(([pattern,versions])=>{
      const start=(versions as Record<string,string>)[version];
      return start && versionNumber(start)<=versionNumber(format)?[new RegExp(pattern)]:[];
    });
    const id=version+'/'+format;
    snapshots.set(id,{keys:new Set(keys),patterns,sampleOnly:sampleOnly[id]??[]});
  }
}
export function entityKeys(ctx:Context){
  return snapshots.get(ctx.version+'/'+ctx.format);
}

