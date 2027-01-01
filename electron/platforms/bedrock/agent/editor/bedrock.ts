import { componentDecision } from '../../compatibility/bedrock';
import {geometryIdentifier,geometryRecords,geometryBody} from '../../native/geometry';
import {oldItem,stockFields,stockFormat,stockItem,stockValue} from '../../items/overrides';
import { documentJson, maskComments, iconKey } from '../../bedrock';
import { inspectNative } from '../../compatibility/inspect';
import { seed, stackShape } from '../../items/catalog';
import { invalid } from '../../items/diagnostics';
import { context, type TargetLike } from '../../compatibility/target';
import { findNodeAtLocation, type Node } from 'jsonc-parser';
import { check, data, digest, fail, object, strictTree, safeResult, type Dict } from '../../../../agent/node/data';
import type { Snapshot } from './port';

const stackKey = 'minecraft:max_stack_size';
const route = ['minecraft:item', 'components', stackKey];
const cap = 512 * 1024;
export function parseResource(text: string, item=false) {
  try {
    const bom = text.startsWith('\ufeff') ? '\ufeff' : '';
    const raw = text.slice(bom.length);
    check(Buffer.byteLength(raw)<=cap,'invalid_resource');
    const body=item ? maskComments(raw) : raw;
    const tree = strictTree(body, cap);
    const doc:unknown = body===raw ? JSON.parse(raw) : documentJson('items/document.json',raw);
    check(object(doc), 'invalid_resource');
    return { tree, doc, raw, bom };
  } catch {
    return fail('invalid_resource');
  }
}
export function readItem(snapshot: Snapshot, target: TargetLike) {
  const { tree, doc, raw, bom } = parseResource(snapshot.text,true);
  check(typeof doc.format_version==='string' && !inspectNative('item',doc,target).some(i=>i.level==='error'),'invalid_resource');
  const item = doc['minecraft:item'];
  check(
    object(item) && object(item.description) && (item.components === undefined || object(item.components)),
    'invalid_resource'
  );
  const id = item.description.identifier;
  const stock=typeof id==='string'?stockFormat(stockItem(target,id),doc.format_version):undefined;
  const legacy=stock && oldItem(stock);
  check(legacy || componentDecision(target,doc.format_version,'item',stackKey).allowed,'invalid_resource');
  check(
    typeof id === 'string' && id.length <= 128 && (!!stock || /^(?!minecraft:)[a-z][a-z0-9_.-]*:[a-z0-9_][a-z0-9_.-]*$/.test(id)),
    'invalid_resource'
  );
  const component = item.components?.[stackKey];
  const path = object(component) ? [...route, 'value'] : route;
  const shape = stackShape(context(target,legacy?context(target).version:doc.format_version));
  check(!!shape,'invalid_resource');
  const stack = component === undefined ? stock?null:seed(stackKey,shape) : object(component) ? component.value : component;
  check(stock && component===undefined && stack===null || typeof stack==='number' && Number.isSafeInteger(stack) && !invalid(shape,stack),'invalid_resource');
  const display=item.components?.['minecraft:display_name'];
  const candidate=typeof display==='string'?display:object(display)?display.value:undefined;
  let translationKey:string|undefined;
  if(typeof candidate==='string'&&candidate.length<=180&&/^item\..+\.name$/.test(candidate)){
    try {safeResult(candidate);translationKey=candidate;} catch {}
  }
  const summary: Dict = {
    resource: snapshot.resource,
    id,
    format: doc.format_version!,
    ...(stock?{override:true,commandName:stock.canonical||null,implicitStack:component===undefined,
      nativeFields:stockFields(stock).flatMap(f=>{
        const value=stockValue(item.components,f);
        return value===undefined?[]:[{component:f.component,field:f.field??'',value:data(value)}];
      })}:{}),
    ...(translationKey?{translationKey}:{}),
    icon: iconKey(item.components?.['minecraft:icon']) ?? null,
    stack,
    revision: snapshot.revision,
    dirty: snapshot.dirty,
    hash: digest(snapshot.text),
  };
  return { summary, tree, raw, bom, path, stack, shape,legacy };
}

function insert(raw: string, components: Node, key: string, value: string) {
  const last = components.children?.at(-1);
  const position = last ? last.offset + last.length : components.offset + 1;
  const first = components.children?.[0];
  const prefix = first ? raw.slice(components.offset + 1, first.offset) : '';
  const padding = prefix.match(/\r?\n[ \t]*$/)?.[0] ?? (last ? ' ' : '');
  return (
    raw.slice(0, position) + (last ? ',' : '') + padding + JSON.stringify(key) + ': ' + value + raw.slice(position)
  );
}

export function patchStack(snapshot: Snapshot, target: TargetLike, size: number) {
  const { summary, raw, bom, path, tree, stack, shape,legacy } = readItem(snapshot, target);
  check(!legacy || stack!==null,'unsupported');
  check(Number.isSafeInteger(size) && !invalid(shape,size), 'bad_args');
  const value = findNodeAtLocation(tree, path);
  const components = findNodeAtLocation(tree, route.slice(0, -1));
  const next =
    stack === size
      ? raw
      : value
        ? raw.slice(0, value.offset) + size + raw.slice(value.offset + value.length)
        : components
          ? insert(raw, components, stackKey, String(size))
          : insert(
              raw,
              findNodeAtLocation(tree, route.slice(0, 1))!,
              'components',
              JSON.stringify({ [stackKey]: size })
            );
  const replacement = bom + next;
  const after = readItem({ ...snapshot, text: replacement }, target);
  check(after.stack === size && after.summary.id === summary.id, 'verification_failed');
  // Exact contiguous edit, without leaking adjacent components. The UI
  // presents this as an expandable native JSON diff alongside semantic values.
  const at = value
    ? value.offset
    : (() => {
        let pos = 0;
        while (pos < raw.length && raw[pos] === next[pos]) pos++;
        return pos;
      })();
  const removed = value && stack !== size ? raw.slice(value.offset, value.offset + value.length) : '';
  const inserted = next.slice(at, at + next.length - raw.length + removed.length);
  const details: Dict = {
    resource: snapshot.resource,
    identifier: summary.id!,
    path: path.join('/'),
    edit: { offset: at + bom.length, removed, inserted },
    from: stack,
    to: size,
    revision: snapshot.revision,
    dirty: snapshot.dirty,
    hash: summary.hash!,
    nextHash: after.summary.hash!,
    changed: snapshot.text !== replacement,
    saved: false,
  };
  return { details, replacement };
}
export function inspectModel(snapshot: Snapshot): Dict {
  const { doc } = parseResource(snapshot.text);
  let geometries;
  try {geometries=geometryRecords(doc);} catch {return fail('invalid_resource');}
  check(Array.isArray(geometries) && geometries.length > 0 && geometries.length <= 64, 'invalid_resource');
  const textures=new Set<string>();
  let bones = 0,
    cubes = 0;
  const list = geometries.map((row) => {
    const g=row.key ? {...geometryBody(row),bones:row.body.bones??[]} : row.body;
    check(object(g) && object(g.description) && Array.isArray(g.bones), 'invalid_resource');
    const id = g.description.identifier;
    check(geometryIdentifier(id) && id.length<=129, 'invalid_resource');
    bones += g.bones.length;
    check(bones <= 512, 'too_large');
    for (const bone of g.bones) {
      check(object(bone) && (bone.cubes === undefined || Array.isArray(bone.cubes)), 'invalid_resource');
      cubes += bone.cubes?.length ?? 0;
      if (Array.isArray(bone.texture_meshes)) for (const mesh of bone.texture_meshes) {
        check(object(mesh)&&typeof mesh.texture==='string','invalid_resource');
        textures.add(mesh.texture);
      }
      check(cubes <= 2048, 'too_large');
    }
    return id;
  });
  const roots=geometries.flatMap(row=>row.key?[row.key]:[]);
  return { resource: snapshot.resource, revision: snapshot.revision, geometries: list, bones, cubes,
    ...(textures.size?{meshTextures:[...textures].slice(0,32)}:{}),
    ...(roots.length?{legacyKeys:roots,localCounts:true}:{}) };
}
