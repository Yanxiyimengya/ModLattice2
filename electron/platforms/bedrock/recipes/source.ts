import {read,array,text as textValue,isObject} from '../../../serialization/values';
import { findNodeAtLocation, parseTree, type Node } from 'jsonc-parser';
import { strictJson } from '../bedrock';
import { format, originals, prefix, projectRecipe, withFields, type Change, type Data, type Recipe } from './model';
import { recipeDraft, stations, type Preset } from './presets';

// Only layout-specific native fields travel between the two drafts. Keep the
// original tokens so switching back also restores large numbers in extensions.
class Fragment {
  constructor(readonly text: string) {}
}
function capture(text: string, r: Recipe, names: string[]): Change {
  const source = text.replace(/^\uFEFF/, '');
  const tree = parseTree(source)!;
  const fields: Data = {};
  for (const name of names) {
    const node = findNodeAtLocation(tree,[r.key,name]);
    fields[name] = node ? new Fragment(source.slice(node.offset,node.offset+node.length)) : undefined;
  }
  return { type:r.type, fields, offset:r.offset };
}

const layoutFields = ['pattern','key','assume_symmetry','ingredients'];
const stationFields = [...layoutFields,'result','group','priority','unlock','input','output','reagent','template','base','addition'];
export function captureLayout(text: string, r: Recipe): Change {
  return capture(text,r,layoutFields);
}

// Station drafts live only in the open document. Keep the description and
// opaque extensions shared, and never carry type-specific fields into another root.
export function captureStation(text: string, r: Recipe): Change {
  const draft = capture(text,r,stationFields);
  draft.fields.tags = r.data.tags;
  return draft;
}

export function changeStation(r: Recipe, mode: Preset, saved?: Change, heat?: string, target: import('../compatibility/target').TargetLike = format(r.json.format_version)): Change {
  const preset = projectRecipe(recipeDraft(textValue(read(r.data,'description','identifier'))??'',target,mode,format(r.json.format_version)));
  const type = preset.type;
  const fields: Data = {};
  const values = saved?.fields ?? preset.data;
  for (const name of stationFields) fields[name] = values[name];
  fields.tags = values.tags;
  if (!saved && r.craft && type === 'shapeless') {
    // Reuse compatible crafting inputs on the first visit. Larger layouts
    // remain intact in their draft instead of being silently truncated.
    const capacity = mode === 'stonecutter' ? 1 : mode === 'cartography_table' ? 2 : 9;
    if (r.used > 0 && r.used <= capacity) {
      fields.ingredients = r.inputs.flatMap(s => s.value === undefined ? [] : [s.value]);
      for (const key of ['result','group','priority','unlock']) fields[key] = r.data[key];
    }
    const extras = Array.isArray(r.data.tags) ? r.data.tags.filter(tag => !stations.shapeless.includes(tag)) : [];
    fields.tags = [...array(preset.data.tags),...extras];
  }
  if (type === 'furnace' && heat && stations.furnace.includes(heat)) {
    const tags = Array.isArray(fields.tags) ? fields.tags : [];
    if (!tags.includes(heat)) fields.tags = [heat,...tags.filter(tag => !stations.furnace.includes(tag))];
  }
  return { type, fields, offset:saved?.offset ?? 0 };
}

// Preserve untouched subtrees verbatim, even after reordering, key splitting
// or changing the root type. Do not stringify a parsed recipe wholesale.
export function writeRecipe(text: string, recipe: Recipe, change: Change) {
  const start = text.startsWith('\uFEFF') ? 1 : 0;
  const tree = parseTree(text.slice(start))!;
  const raw = (node: Node) => text.slice(start + node.offset,start + node.offset + node.length);
  const nodes = new WeakMap<object,Node>();
  function index(value: unknown, node: Node) {
    if (!value || typeof value !== 'object') return;
    nodes.set(value,node);
    if (Array.isArray(value)) node.children?.forEach((v,i) => index(value[i],v));
    else for (const p of node.children ?? []) index(read(value,p.children![0].value),p.children![1]);
  }
  index(recipe.json,tree);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const unit = text.match(/\n([ \t]+)"/)?.[1] ?? '  ';
  function render(value: unknown, depth: number, before?: unknown, from?: Node): string {
    if (value instanceof Fragment) return value.text;
    if (from && value === before) return raw(from);
    if (typeof value !== 'object' || !value) return JSON.stringify(value);
    const native = nodes.get(value);
    if (native) return raw(native);
    const list = Array.isArray(value), pad = eol + unit.repeat(depth);
    const [a,b] = list ? ['[',']'] : ['{','}'];
    const source = isObject(value) ? originals.get(value) : undefined;
    const props = new Map(nodes.get(source ?? {})?.children?.map(p => [p.children![0].value,p.children![1]]));
    const parts = list ? value.map(v => render(v,depth+1)) : Object.entries(value).map(([k,v]) =>
      JSON.stringify(k) + ': ' + render(v,depth+1,source?.[k],props.get(k)));
    if (!parts.length) return a+b;
    if (list && value.every(v => typeof v === 'string')) return a + parts.join(', ') + b;
    return a + pad + unit + parts.join(',' + pad + unit) + pad + b;
  }
  const key = change.type ? prefix + change.type : recipe.key;
  const body = withFields(recipe.data,change.fields);
  const root = withFields(recipe.json, { [recipe.key]:undefined, [key]:body });
  const result = text.slice(0,start + tree.offset) + render(root,0) + text.slice(start + tree.offset + tree.length);
  strictJson(result);
  return result;
}
