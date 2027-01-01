import { isObject, read as readField } from '../../../serialization/values';
import {context,type TargetLike} from './target';
import evidence from './stackEvidence.json';

export type StackRole='recipe'|'loot'|'trade';
interface RecordRow {
  raw:string;
  recipe?:string;
  trade?:string;
  loot?:string;
  alias?:string;
  flat?:string;
  proof?:string;
}
const tables=new Map<string,Map<string,RecordRow>>();
function table(version:string) {
  let result=tables.get(version);
  if (!result) {
    const profiles:Record<string,number[]>=evidence.profiles;
    if (!Object.hasOwn(profiles,version)) return;
    result=new Map(profiles[version].map(i=>[evidence.entries[i].raw,evidence.entries[i]]));
    tables.set(version,result);
  }
  return result;
}

// An entity color index is a known dynamic source, never a number.
// Undefined means no data was specified. Null means an unknown range, a
// conflicting encoding or an invalid field. Never coerce either to zero.
export type StackData=number|'color'|null|undefined;
export function stackData(row:unknown):StackData {
  if (!isObject(row)) return;
  const list=row.functions ?? readField(row,'slots','functions');
  const name=(f:unknown)=>String(readField(f,'function')??readField(f,'params','function')??readField(f,'type')??'').replace(/^minecraft:/,'');
  const found=Array.isArray(list)?list.filter(f=>['set_data','set_data_from_color_index'].includes(name(f))):[];
  if (found.length>1 || found.length && row.data!==undefined) return null;
  if (found.length) {
    const f=found[0];
    if (name(f)==='set_data_from_color_index') return 'color';
    const data=f.params?.data??f.data;
    return Number.isSafeInteger(data)?data:null;
  }
  return row.data===undefined || typeof row.data==='number' && Number.isSafeInteger(row.data)?row.data:null;
}
export function stackParts(raw:string,data?:StackData) {
  // A two-part identifier such as lab:42 is a valid custom ID.
  const suffix=/^([^:]+:[^:]+):(-?\d+)$/.exec(raw);
  const base=suffix?suffix[1]:raw;
  const n=suffix?Number(suffix[2]):undefined;
  const aux=suffix?data===undefined && Number.isSafeInteger(n) && String(n)===suffix[2]?n:null:data;
  const id=base.includes(':')?base:'minecraft:'+base;
  const key=base+(typeof aux==='number'?':'+aux:'');
  return {id,aux,key};
}
export function stackObservation(target:TargetLike,raw:string,role:StackRole,data?:StackData) {
  const parts=stackParts(raw,data);
  const row=parts.aux!==null && !raw.includes('|') && parts.id.startsWith('minecraft:')
    ? table(context(target).version)?.get(parts.key+(parts.aux==='color'?'|color':'')) : undefined;
  const sample=row?.[role];
  // Only exact, role-scoped occurrences may affect a validation decision.
  // Variant previews remain useful where the same data is known in a recipe.
  return {...parts,sample,alias:sample?row?.alias:undefined,flat:row?.flat,proof:row?.proof};
}

export const legacyVariants=new Set(['dye','boat','chest_boat','stonebrick','wool','banner_pattern','carpet','log','log2','wood','skull','sapling']
  .map(name=>'minecraft:'+name));
