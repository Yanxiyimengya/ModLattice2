import { makeProvider, type Choice, type Scope } from './selection';
import type { Resource } from '../loot/editor';

export function inventoryRow(entry:Resource):Choice & {entry:Resource} {
  const kind=entry.sourceKind??entry.kind;
  const aliases=entry.path?[entry.path]:[...entry.aliases??[]];
  if (entry.id.startsWith('minecraft:')) aliases.push(entry.id.slice(10));
  if (entry.kind==='loot') aliases.push(entry.id.replace(/\.json$/,''));
  return {
    entry, id:entry.id, name:entry.label, origin:entry.origin, kind, type:kind, path:entry.path,
    aliases, keywords:entry.searchNames, tags:entry.itemTags, thumbnail:entry.image, baked:entry.baked,
    preview:entry.kind==='item'?entry.path:undefined,pack:entry.pack,packName:entry.packName,
  };
}

export function inventoryProvider(entries:readonly Resource[], kind:Resource['kind'],
  accept?:(row:Resource)=>boolean, required?:string, scope:Scope={}) {
  return makeProvider(entries.filter(r=>r.kind===kind).map(inventoryRow),
    {...scope,required,accept:r=>(!accept||accept(r.entry)) && (!scope.accept||scope.accept(r))});
}
