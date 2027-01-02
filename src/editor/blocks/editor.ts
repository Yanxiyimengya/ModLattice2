import { computed, ref, watch, type Ref } from 'vue';
import { findNodeAtLocation, parseTree } from 'jsonc-parser';
import { object, strictJson, type Catalog, type Entry } from '../../../electron/platforms/bedrock/bedrock';
import { blockModel, diagnoseBlock, type Issue, type Resources } from '../../../electron/platforms/bedrock/blocks/diagnostics';
import { blockKey, resolveState, type Selection } from '../../../electron/platforms/bedrock/blocks/state';
import { geometryMatches, terrainPath, type Data, type Face } from '../../../electron/platforms/bedrock/blocks/materials';
import { diagnostic, failure, msg } from '../../../electron/i18n';
import type { LogEntry } from '../consoleMessages';
import type { useDocuments } from '../documents';
import { provideFaceEditing } from './faceEditing';
import {sampleKeys} from '../../../electron/platforms/bedrock/compatibility/catalogKeys';

export interface Draft {
  data: Data;
  id: string;
  format: string;
  revision: number;
  entry: Entry;
  resolved: ReturnType<typeof resolveState>;
}
function lookup(catalog: Catalog, entries:readonly {path:string;folder:boolean}[]): Resources | undefined {
  if (catalog.roots.rp === undefined) return;
  const paths = new Set(catalog.objects.filter(row => row.kind === 'texture' && !row.issue).map(row => row.path));
  const local=new Set(entries.filter(row=>!row.folder).map(row=>row.path));
  const stock=sampleKeys(catalog.target,'texturePath');
  const found=(file:string)=>paths.has(file)||!local.has(file)&&stock.has(file.slice(catalog.roots.rp!.length));
  return {
    geometry: id => geometryMatches(catalog,id).flatMap(row => {
      const info = row.models?.[id];
      return info ? [blockModel(info, row.path, catalog.roots.rp!)] : [];
    }),
    texture: name => {
      if (Object.hasOwn(catalog.terrainVariants ?? {},name)) {
        const files = catalog.terrainVariants![name];
        if (!files.length || files.some(file => file && !found(file))) return 'missing';
        if (files.includes('')) return 'external';
      }
      if (!Object.hasOwn(catalog.terrain ?? {},name)) return name.startsWith('ml_block_') ? 'missing' : 'external';
      return found(catalog.terrain![name]) ? 'ok' : 'missing';
    },
  };
}

export function useBlocks(session: string, target: () => string, docs: ReturnType<typeof useDocuments>,
    catalog: Ref<Catalog>, entry: Ref<Entry | undefined>, refresh: () => Promise<void>, entries:Ref<{path:string;folder:boolean}[]>) {
  const face = ref<Face>();
  const faceEditing = provideFaceEditing();
  const selection = ref<Selection>({});
  watch(docs.selected, () => { faceEditing.end(); face.value = undefined; selection.value = {}; }, { flush: 'sync' });
  watch(() => !!face.value, (selected, _, cleanup) => {
    if (!selected) return;
    function outside(event: Event) {
      // The canvas resolves clicks after distinguishing a pick from an orbit.
      // Only the face buttons count inside the net, leaving its gaps clickable.
      if (event.target instanceof Element && event.target.closest(
        'canvas[data-face], .face-net [data-face], .block-mapping, [data-block-render], .face-actions [role=menu], .block-look dialog'
      )) return;
      face.value = undefined;
    }
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    document.addEventListener('pointerdown', outside, options);
    document.addEventListener('click', outside, options);
    cleanup(() => controller.abort());
  });
  const parsed = computed(() => {
    const doc = docs.current.value, row = entry.value;
    if (row?.kind !== 'block' || !doc?.model || !doc.revision) return;
    const text = doc.model.getValue();
    try {
      const json = strictJson(text);
      const data = json?.[blockKey];
      const issues = diagnoseBlock(json, {...catalog.value.target,version:target()}, lookup(catalog.value,entries.value), 'draft');
      const id = data?.description?.identifier;
      if (catalog.value.objects.some(o => o.kind === 'block' && o.path !== doc.path && o.id === id)) {
        issues.push({ keys: [blockKey,'description','identifier'], message: msg('errors.idTaken'), level: 'error' });
      }
      const editable = object(data) && object(data.description) && typeof id === 'string'
        && (data.components === undefined || object(data.components));
      return { text, issues, row, data: editable ? data : undefined, id, format: String(json.format_version ?? ''), revision: doc.revision };
    } catch (error) {
      return { text, issues: [{ keys: [], message: diagnostic(error), level: 'error' }], data: undefined };
    }
  });
  const draft = computed<Draft | undefined>(() => {
    const raw = parsed.value;
    if (!raw?.data || docs.current.value?.sourceMode) return;
    return { data: raw.data, id: raw.id, entry: raw.row!, format: raw.format!, revision: raw.revision!,
      resolved: resolveState(raw.data, selection.value) };
  });
  const preview = computed(() => draft.value && ({
    data: draft.value.resolved.data, format: draft.value.format, identifier: draft.value.id, target: target(),
  }));
  const problems = computed<LogEntry[]>(() => {
    const raw = parsed.value;
    const doc = docs.current.value;
    if (!raw?.issues.length || !doc?.model) return [];
    const root = parseTree(raw.text);
    const model = doc.model;
    return raw.issues.map((issue,i) => {
      const path: Issue['keys'] = [...issue.keys];
      while (path.length && root && !findNodeAtLocation(root,path)) path.pop();
      const node = root && findNodeAtLocation(root,path);
      const a = model.getPositionAt(node?.offset ?? 0), b = model.getPositionAt((node?.offset ?? 0) + (node?.length ?? 0));
      const range = { startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column };
      const location = a.lineNumber + ':' + a.column;
      return { id: 'block:' + doc.path + ':' + i, level: issue.level === 'error' ? 'error' : 'warning', location,
        message: msg('errors.file', { path: issue.keys.join('.') || doc.path, reason: issue.message }),
        action: { icon: 'arrowUpRight', label: msg('workbench.goTo'), tooltip: doc.path + ' / ' + location,
          primary: true, run: () => { void docs.navigate(doc.path,range); } } };
    });
  });
  async function register(path: string) {
    const atlas = docs.files.find(f => f.path === terrainPath(catalog.value.roots.rp ?? ''));
    if (atlas && (atlas.dirty || atlas.saving || atlas.external)) throw failure('blocks.badAtlas');
    const address=catalog.value.objects.find(e=>e.path===path)?.virtualPath;
    const key = await window.desktop.registerTerrain(session,address??path,catalog.value.terrainHash ?? null,true);
    await refresh();
    if (catalog.value.terrain?.[key] !== path) throw failure('studio.reselect');
    return address?.startsWith('/textures/')?address:key;
  }
  return { face, faceEditing, selection, draft, preview, problems, register };
}
