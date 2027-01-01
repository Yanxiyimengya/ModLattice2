import type {Params} from '../../../composition/tree';
import { documentJson, targetContext } from '../bedrock';
import { detectRoots, readNative } from '../catalog';
import { resources } from '../../../files';
import type { ProjectInfo } from '../../../api';
import { failure } from '../../../i18n';
import { lootRegistry, lootTree, missingParameter } from './definitions';
import { lootCodec } from './codec';
import { cyclic, isTablePath, references, tableKey, type Graph } from './references';

export function validateNative(path: string, doc: Params, target: string, graph: Graph) {
  const refs = references(doc);
  if (refs.some(name => !isTablePath(name))) throw failure('loot.invalidTable');
  if (!path.startsWith('loot_tables/')) return;
  if (!targetContext(target).known) return;
  const registry = lootRegistry(target);
  const tree = lootTree(registry, lootCodec(registry).read(doc));
  const issue = tree.validate()[0];
  if (issue) {
    const field = missingParameter(registry, tree.row(issue.id)!.block, issue.reason);
    if (field) throw failure('loot.missingField', { field });
    throw failure('loot.invalid');
  }
  graph.set(tableKey(path), refs);
  if (cyclic(graph, path)) throw failure('loot.loop');
}

// Re-check native source edits and Save As against the other on-disk tables inside the writer queue.
export async function validateSave(project: ProjectInfo, file: string, text: string) {
  const list = await resources(project.path);
  const prefix = (await detectRoots(project, list)).bp;
  if (prefix === undefined || !file.startsWith(prefix + 'loot_tables/')) return;
  const name = file.slice(prefix.length);
  const doc = documentJson(file,text);
  const graph: Graph = new Map();
  validateNative(name, doc, project.version, graph);
  const paths = new Map(list.filter(f => !f.folder && f.path.startsWith(prefix + 'loot_tables/') && /\.json$/i.test(f.path))
    .map(f => [tableKey(f.path.slice(prefix.length)), f.path]));
  const pending = new Set(references(doc).map(tableKey));
  for (const key of pending) {
    if (key === tableKey(name)) throw failure('loot.loop');
    const path = paths.get(key);
    if (!path) continue; // A vanilla or external table is not assumed to be missing.
    const other = await readNative(project.path, path);
    for (const ref of references(other.value)) pending.add(tableKey(ref));
  }
}
