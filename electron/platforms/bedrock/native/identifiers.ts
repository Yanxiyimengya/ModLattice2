import type {Catalog,Entry} from '../bedrock';
import type {Registry} from '../references/graph';
import {isNative} from './registry';

// The editor picker and the Agent must resolve the same registry value.
export function identifiers(catalog:Catalog,entry:Entry,type:Registry) {
  if (type==='render') return entry.renderIds??[];
  if (type==='sound') return entry.soundIds??[];
  if (type==='blockSound') return entry.blockSoundIds??[];
  if (type==='namedSound') return entry.namedSoundIds??[];
  if (entry.kind!==type && !(type==='stack' && (entry.kind==='block' || entry.kind==='item'))) return [];
  if (type==='texture' || type==='audio') return [entry.subpack?.relative??entry.path.slice(catalog.roots.rp?.length??0)];
  if (isNative(entry.kind)) return entry.nativeIds??[];
  return entry.id?[entry.id]:[];
}
