import { array, read, record } from '../../../serialization/values';
import { object } from '../bedrock';

export function isTablePath(value: unknown): value is string {
  return typeof value === 'string' && /^loot_tables\/.+/i.test(value) && !value.endsWith('/') && !/\.(jsonc|js|txt|mcfunction)$/i.test(value) &&
    !/[\\:\0]/.test(value) && value.split('/').every(part => part && part !== '.' && part !== '..');
}

// Command overloads expect a BP-relative stem without the loot_tables prefix.
export function containerCommand(path: string) {
  if (!isTablePath(path) || !/^loot_tables\/[a-z0-9_./-]+\.json$/i.test(path)) return;
  return '/loot insert ~ ~-1 ~ loot "' + path.slice('loot_tables/'.length,-5) + '"';
}

// Only follow native reference fields, never arbitrary strings in unrecognized payloads.
export function references(value: unknown) {
  const refs = new Set<string>();
  const add = (s: unknown) => { if (typeof s === 'string') refs.add(s); };
  for (const kind of ['minecraft:entity', 'minecraft:block']) {
    const data = read(value,kind);
    if (!object(data)) continue;
    const components = [data.components, ...Object.values(record(data.component_groups)),
      ...array(data.permutations).map(p=>read(p,'components'))];
    for (const set of components) {
      const path = read(set,'minecraft:loot');
      add(kind === 'minecraft:block' ? path : read(path,'table'));
      add(read(set,'minecraft:equipment','table'));
    }
  }
  for (const pool of array(read(value,'pools'))) {
    for (const entry of array(read(pool,'entries'))) {
      if (!object(entry)) continue;
      if (entry?.type === 'loot_table' || entry?.type === 'minecraft:loot_table') add(entry.name);
      for(const fn of array(entry.functions))
        if(object(fn) && (fn.function==='fill_container'||fn.function==='minecraft:fill_container'))add(fn.loot_table);
      if (Array.isArray(entry?.pools)) references(entry).forEach(add);
    }
  }
  return [...refs];
}

export const tableKey = (name: string) => (name.toLowerCase().endsWith('.json') ? name : name + '.json').toLowerCase();
export type Graph = Map<string, string[]>;
export function reaches(graph: Graph, start: string, target: string) {
  const seen = new Set([tableKey(start)]);
  for (const key of seen) {
    if (key === tableKey(target)) return true;
    for (const ref of graph.get(key) ?? []) seen.add(tableKey(ref));
  }
  return false;
}
export const cyclic = (graph: Graph, key: string) =>
  graph.get(tableKey(key))?.some(next => reaches(graph, next, key)) ?? false;
