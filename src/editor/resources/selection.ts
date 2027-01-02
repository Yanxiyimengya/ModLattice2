import type { ResourceItem, ResourceProvider } from 'lattice-ui';
import type { Entry } from '../../../electron/platforms/bedrock/bedrock';
import type { ModelRef } from '../iconSources';

export const sources = ['project','dependency','vanilla'] as const;
export type Origin = typeof sources[number];
export interface Choice extends ResourceItem {
  kind: string;
  origin: Origin;
  path?: string;
  pack?: string;
  packName?: string;
  aliases?: readonly string[];
  keywords?: readonly string[];
  tags?: readonly string[];
  preview?: string | ModelRef;
  baked?: boolean;
  // UI identity and the native value are separate. A pack UUID never enters BP/RP.
  key?: string;
}
export interface Scope<T extends Choice = Choice> {
  kinds?: readonly string[];
  origins?: readonly Origin[];
  tag?: string;
  accept?: (row:T) => boolean;
  required?: string;
}
export function permits<T extends Choice>(row:T, scope:Scope<T>) {
  return (!scope.origins || scope.origins.includes(row.origin)) &&
    (!scope.kinds || scope.kinds.includes(row.kind)) &&
    (!scope.tag || !!row.tags?.includes(scope.tag)) && (!scope.accept || scope.accept(row));
}
const searchText=new WeakMap<Choice,string>();
export function matcher(query:string) {
  const words=query.trim().toLowerCase().split(/\s+/);
  if (!words[0]) return ()=>true;
  return (row:Choice)=>{
    let text=searchText.get(row);
    if(text===undefined) {
      text=[row.name,row.id,row.kind,row.type,row.path,row.packName,row.origin,...row.aliases??[],...row.keywords??[]].join(' ').toLowerCase();
      if(row.key)searchText.set(row,text);
    }
    for (const word of words) {
      if (word.startsWith('#')) {
        if(!row.tags?.some(tag=>tag.toLowerCase().includes(word.slice(1))))return false;
      } else if(!text.includes(word))return false;
    }
    return true;
  };
}
export function matches(row:Choice, query:string) {return matcher(query)(row);}
export function select<T extends Choice>(rows:readonly T[], scope:Scope<T>, query='') {
  const match=matcher(query);
  return rows.filter(row => permits(row,scope) && match(row));
}
export type Indexed<T extends Choice = Choice> = T & { key:string };
export interface Selection<T extends Choice = Choice> extends ResourceProvider {
  rows: readonly Indexed<T>[];
  exact(id:string): Indexed<T> | undefined;
  byKey(key:string): Indexed<T> | undefined;
}

// Index candidates before applying field predicates. Hiding an override via a
// filter cannot make a shadowed stack addressable. Ambiguous paths are never
// accepted as a drag, even when their individual definitions are selectable.
export function makeProvider<T extends Choice>(input:readonly T[], scope:Scope<T>={}):Selection<T> {
  const ids = new Map<string,Indexed<T> | null>();
  const aliases = new Map<string,Indexed<T> | null>();
  const keys = new Map<string,Indexed<T>>();
  const rows: Indexed<T>[] = [];
  const rank = new Map<string,number>();
  for (const item of input) {
    const base = item.key ?? JSON.stringify([item.origin,item.pack,item.kind,item.path,item.id]);
    let key = base, i = 1;
    while (keys.has(key)) key = base + '/' + ++i;
    const row = {...item,key};
    keys.set(key,row);
    const priority = sources.indexOf(row.origin);
    const previous = rank.get(row.id) ?? Infinity;
    if (priority <= previous) {
      ids.set(row.id,priority===previous ? null : row);
      rank.set(row.id,priority);
    }
    for (const alias of new Set(row.aliases)) if (alias && alias!==row.id)
      aliases.set(alias,aliases.has(alias) ? null : row);
    if (permits(row,scope)) rows.push(row);
  }
  function exact(id:string) {
    const row = ids.has(id) ? ids.get(id) : aliases.get(id);
    if (row && ids.get(row.id)===row && permits(row,scope)) return row;
  }
  return {
    rows, exact, byKey:key=>keys.get(key),
    resolve(id) {
      const row = exact(id);
      return row && (row.id===id ? row : {...row,id});
    },
    validate:item => !item ? scope.required : undefined,
    query({search,types,signal}) {
      if (signal.aborted) return [];
      const match=matcher(search);
      return rows.filter(r => exact(r.id)===r && (!types.length || types.includes(r.type)) && match(r));
    },
  };
}

export function assetProvider(entries:readonly Entry[], required?:string) {
  return makeProvider(entries.filter(e=>!e.issue && (e.kind==='texture' || e.kind==='model')).map(e=>({
    id:e.path, name:e.label, type:e.kind, kind:e.kind, path:e.virtualPath??e.path, preview:e.path, origin:'project' as const,keywords:e.geometry,
  })),{required});
}
