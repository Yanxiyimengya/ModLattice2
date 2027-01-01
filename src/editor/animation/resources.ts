import { makeProvider } from '../resources/selection';
import type { MotionResource } from '../../../electron/platforms/bedrock/controllers/binding';
import { plugin } from '../../../electron/platforms/bedrock/bedrock';

// A path from a drag must never silently pick the first ID in a multi-ID file.
export function motionPicker(resources:MotionResource[], exclude?:string) {
  const paths = new Map<string,string | null>();
  const counts = new Map<string,number>();
  for (const r of resources) {
    paths.set(r.path,paths.has(r.path) ? null : r.id);
    counts.set(r.id,(counts.get(r.id) ?? 0)+1);
  }
  const rows = resources.filter(r => !r.issue && r.id!==exclude && counts.get(r.id)===1)
    .map(({id,path,kind,label}) => ({ id,kind,origin:'project' as const,aliases:paths.get(path)===id?[path]:[],
      name:label ? paths.get(path)===id ? label : label+' / '+id : id.split('.').at(-1)!,
      path,type:plugin(kind).label,icon:kind==='controller'||kind==='behaviorController'?'link' as const:kind==='behaviorAnimation'?'scrub' as const:'command' as const }));
  const provider=makeProvider(rows);
  return { exact:provider.exact,provider,types:[...new Set(rows.map(r=>r.type))] };
}
