import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {removalGraph} from './references/removal';
import type {NativeProject} from '../../application/nativeProject';
import { type ReferenceIndex } from './references';
import type { TextureBindings } from './references/atlas';
import { failure, msg } from '../../i18n';
import { patch, strictJson, type Catalog, type Entry, type ImportRule } from './bedrock';
import { readImports } from './catalog';
import { conflict, optional, type Change } from '../../changes';
import { digest, encodeText, metadataFolder, projectFile, readBytes, sourceFolder } from '../../files';
import { readDisk } from './editor/disk';
import { deletionBaseline, libraryEntry, members, type Organize } from './folders';
import { eggName } from './entities/schema';
import { nameKey, texts } from './languages';
import { langLine } from './localization';
import { maxAssetBytes } from '../../texture';

type Removal = Extract<Organize, { op: 'delete' | 'remove' }>;

function removedNames(index:ReferenceIndex,catalog:Catalog,selected:Entry[],removed:Set<string>) {
  const names = new Set<string>();
  for (const entry of selected) {
    if (entry.id && ['item','block','entity'].includes(entry.kind)) names.add(nameKey(entry));
    if (entry.id && entry.kind==='entity') names.add(eggName(nameKey(entry)));
  }
  for (const entry of catalog.objects) {
    if (!removed.has(entry.path) && entry.translation) {
      names.delete(entry.translation);
      if (entry.kind==='entity') names.delete(eggName(entry.translation));
    }
  }
  index.namesUsed(names,removed);
  return names;
}

// Remove only unshared, conventional display-name rows. Preserve custom keys,
// comments on other lines, the BOM, original line endings and language list.
async function removeNames(root: string, catalog: Catalog, names: Set<string>, changes: Change[]) {
  const table = catalog.languages;
  if (!names.size) return;
  if (table.error) throw failure('errors.tableWrite');
  for (const locale of table.locales) {
    if (!table.hashes[locale]) continue;
    const relative = texts(catalog.roots) + locale + '.lang';
    const file = await projectFile(root, relative);
    const { hash, content } = await readDisk(file);
    if (hash !== table.hashes[locale]) throw conflict();
    const bom = content.startsWith('\uFEFF') ? '\uFEFF' : '';
    const next = bom + content.slice(bom.length).split(/(?<=\n)/).filter(line => {
      const match = line.replace(/\r?\n$/, '').match(langLine);
      return !match || !names.has(match[1]);
    }).join('');
    if (next !== content) changes.push({ file, hash, data: encodeText(relative, next) });
  }
}

// One preflight for single files, arbitrary batches and permanent folder
// removal. No caller-provided path is unlinked without a live catalog match.
import {removeBiomeSource} from './biomeAssets';
export async function deletionChanges(root: string, catalog: Catalog, change: Removal,
  index: ReferenceIndex, bindings: TextureBindings,owner?:NativeProject) {
  const files = change.deleteFiles;
  if (!Array.isArray(files) || !files.length) throw conflict();
  const approved = new Map(files.map(row => [row.path, row.hash]));
  const selected = change.op === 'remove' ? members(catalog, change.id)
    : catalog.objects.filter(e => libraryEntry(e) && approved.has(e.path));
  const expected = deletionBaseline(catalog, selected);
  if (approved.size !== files.length || selected.length !== files.length || selected.some(e => !approved.has(e.path))
      || !isDeepStrictEqual(change.expected, expected)) throw conflict();
  const cascade=await removalGraph(root,catalog,index,selected,owner);
  const {removed,entries}=cascade;
  const changes: Change[] = [...cascade.updates];
  let total = 0;
  for(const entry of entries){
    if(entry.biomeAsset&&!removed.has(entry.biomeAsset.primary))throw conflict();
    await removeBiomeSource(root,entry,changes);
  }
  index.assertComplete(removed);
  const report = index.query({paths:[...removed],deleting:true},removed);
  await bindings.classify(root,index,report);
  const rules = await readImports(root);
  if (rules.hash !== expected.imports) throw conflict();
  let text = rules.text;
  const originals = new Map<string, ImportRule>();
  for (const entry of entries) {
    const relative = entry.path;
    const file = await projectFile(root, relative);
    const bytes = await readBytes(file, maxAssetBytes);
    total += bytes.length;
    if (total > 128 * 1024 * 1024) throw failure('errors.deleteSize');
    const hash = digest(bytes);
    if ((approved.has(relative)&&approved.get(relative)!==hash) || (entry.hash && entry.hash !== hash)
        || (index.hash(relative)&&index.hash(relative)!==hash)) throw conflict();
    if (/\.json$/i.test(relative) && !entry.hash && !index.hash(relative)) throw failure('errors.file', {
      path: relative, reason: entry.issue ?? msg('errors.invalidJson'),
    });
    changes.push({ file, hash, data: null });
    const rule = rules.files[relative];
    if (rule) {
      if (rule.kind !== entry.kind) throw conflict();
      text = patch(text, ['files', relative], undefined);
      originals.set(rule.source.toLowerCase(), rule);
    }
  }
  const names = removedNames(index, catalog, entries, removed);
  await removeNames(root, catalog, names, changes);
  if (text !== rules.text) {
    const file = path.join(await metadataFolder(root), 'imports.json');
    changes.push({ file, hash: rules.hash, data: encodeText(file, text) });
    for (const rule of Object.values(strictJson(text).files) as ImportRule[]) originals.delete(rule.source.toLowerCase());
    for (const rule of originals.values()) {
      const file = path.join(await sourceFolder(root), rule.source);
      const original=await optional(file);
      if (original && digest(original)!==rule.sourceHash) throw conflict();
      if (original) changes.push({ file, hash: rule.sourceHash, data: null });
    }
  }
  const manualMappings=report.mappings.filter(m=>!m.managed).map(m=>({path:m.path,key:m.id}));
  return {changes, report, dynamicCount:report.dynamic.length, manualMappings,removed,retained:cascade.retained,atlasKeys:cascade.atlasKeys};
}
