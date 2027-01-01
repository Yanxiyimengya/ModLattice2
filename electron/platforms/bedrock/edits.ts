
import { documentJson, patch, validId } from './bedrock';
import { digest } from '../../hosts/node';
import type { ProjectSnapshot } from '../../kernel';
import { validKey, validTranslation } from './languages';
import { langLine } from './localization';
import { ownership } from './projection';
import { atlasPath, ensure, isObject, itemPath, ownershipPath, pngPath, textOf, type Path } from './schema';
import { materialize, type BedrockChange, type CommitOptions } from './workspace';
import { rows, type Index } from './workspace/codec';
import { imports, read, type Row } from './workspace/schema';
import { moveImport } from './sidecars';
import { planItemKey } from './itemKey';

type ItemField = 'key' | 'displayName' | 'maxStackSize' | 'icon';
export type Request =
  | { type: 'item'; id: string; field: ItemField; value: number | string }
  | { type: 'native'; id: string; field: ItemField; text: string }
  | { type: 'move'; id: string; path: string }
  | { type: 'translation'; id: string; key: string; value: string };


type Outputs = Map<string, Uint8Array>;

function atlasBindings(index: Index, id: string) {
  const atlas = index.files.get(atlasPath);
  if (!atlas || atlas.file.codec !== 'json') return [];
  return atlas.file.slots.filter(slot => slot.field === 'reference' &&
    atlas.record.references.some(edge => edge.role === slot.role && edge.target === id));
}

function changeItem(base: ProjectSnapshot, index: Index, entry: Row, expected: Outputs,
  action: Extract<Request, { type: 'item' | 'native' }>) {
  const { path, file, record } = entry;
  ensure(file.codec === 'json' && record.kind === 'item' && itemPath.test(path), 'item', path);
  const { field } = action;
  ensure(['key', 'maxStackSize', 'displayName', 'icon'].includes(field), 'field', path);
  const current = textOf(expected.get(path)!);
  const previous = file.slots.find(slot => slot.field === 'key' ? field === 'key'
    : slot.field === 'property' ? slot.property[0] === field
    : slot.field === 'reference' ? slot.role === field : slot.field === 'literal' && field === 'icon' && slot.registry === 'icon');
  const at: Path = previous?.at ?? ['minecraft:item', 'components', field === 'icon' ? 'minecraft:icon' :
    field === 'displayName' ? 'minecraft:display_name' : 'minecraft:max_stack_size'];
  let value: unknown;
  if (action.type === 'native') {
    ensure(typeof action.text === 'string' && Buffer.byteLength(action.text) <= 4 * 1024 * 1024, 'size', path);
    ensure(previous, 'unauthorized', path);
    value = read(documentJson(path, action.text), at);
  } else {
    value = action.value;
    if (field === 'icon') {
      ensure(typeof value === 'string', 'reference');
      const keys = atlasBindings(index, value).map(slot => String(slot.at[1]));
      const old = previous?.field === 'reference' && previous.via;
      if (old && keys.includes(old)) value = old;
      else {
        ensure(keys.length === 1, 'ambiguousIcon', path);
        value = keys[0];
      }
    }
  }
  ensure(field === 'key' ? previous?.field === 'key' && previous.owner === entry.owner &&
    typeof value === 'string' && validId(value) :
    field === 'maxStackSize' ? typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 64 :
    typeof value === 'string', 'value', path);
  if (!previous && field === 'displayName') value = { value };
  if (!previous && field === 'icon') value = { textures: { default: value } };
  const text = patch(current, at, value, path);
  ensure(action.type !== 'native' || text === action.text, 'unauthorized', path);
  expected.set(path, Buffer.from(text));
  if (field === 'key' && typeof value === 'string' && value !== record.key) {
    return planItemKey(base, index, entry, value, action.type === 'native', expected);
  }
}

function move(index: Index, entry: Row, expected: Outputs, path: string) {
  const { file, record } = entry;
  ensure(record && typeof path === 'string' && !expected.has(path) &&
    ((record.kind === 'item' && itemPath.test(path)) || (record.kind === 'texture' && pngPath.test(path))), 'move', path);
  const nextPath = path.slice(3);
  expected.set(path, expected.get(entry.path)!);
  expected.delete(entry.path);
  if (record.references.some(edge => edge.role === 'original')) {
    const rules = expected.get(imports);
    ensure(rules, 'variantMove', imports);
    expected.set(imports, Buffer.from(moveImport(textOf(rules), entry.path, path, path.slice(0, 3))));
  }
  const bindings = atlasBindings(index, record.id);
  if (record.kind !== 'texture' || !bindings.length) return;
  let text = textOf(expected.get(atlasPath)!);
  const changed = new Set<string>();
  for (const slot of bindings) {
    const original: string = JSON.parse(slot.token);
    text = patch(text, slot.at, original.endsWith('.png') ? nextPath : nextPath.slice(0, -4), atlasPath);
    changed.add(String(slot.at[1]));
  }
  expected.set(atlasPath, Buffer.from(text));
  const bytes = expected.get(ownershipPath);
  if (bytes) {
    let content = textOf(bytes);
    ownership(bytes).forEach((row, index) => {
      if (isObject(row) && row.atlas === atlasPath && changed.has(String(row.key)) &&
          row.texture === file.path.slice(0, -4)) {
        content = patch(content, ['bindings', index, 'texture'], nextPath.slice(0, -4));
      }
    });
    expected.set(ownershipPath, Buffer.from(content));
  }
}

function translate(entry: Row, expected: Outputs, key: string, value: string) {
  const { path, record } = entry;
  ensure(record?.kind === 'translation' && entry.file.codec==='lang' && validKey(key) && validTranslation(value), 'translation', path);
  const source = textOf(expected.get(path)!);
  const lines = source.replace(/^\uFEFF/, '').split(/(\r?\n)/);
  const rows = lines.map(line => line.match(langLine));
  const index = rows.findIndex(match => match?.[1] === key);
  ensure(index >= 0 && !rows.slice(index + 1).some(match => match?.[1] === key), 'translationOwner', path);
  lines[index] = key + '=' + value + (rows[index]?.[3] ?? '');
  const bytes = Buffer.from((source.startsWith('\uFEFF') ? '\uFEFF' : '') + lines.join(''));
  expected.set(path, bytes);

}


export function plan(base: ProjectSnapshot, profileId: string, action: Request) {
  const index = rows(base);
  const entry = index.owners.get(action.id);
  ensure(entry && entry.owner === action.id, 'owner', action.id);
  const original = materialize(base, profileId).files;
  const expected = new Map(original);
  const options: CommitOptions = { profileId };
  let verify: ((candidate: ProjectSnapshot) => void) | undefined;
  if (action.type === 'item' || action.type === 'native') verify = changeItem(base, index, entry, expected, action);
  else if (action.type === 'move') {
    move(index, entry, expected, action.path);
    options.moves = [{ from: entry.path, to: action.path }];
  } else if (action.type === 'translation') translate(entry, expected, action.key, action.value);
  else ensure(false, 'action');
  const changes: BedrockChange[] = [];
  for (const path of new Set([...original.keys(), ...expected.keys()])) {
    const before = original.get(path), data = expected.get(path) ?? null;
    if (data && before && !Buffer.compare(before, data)) continue;
    changes.push({ path, hash: before ? digest(before) : null, data });
  }
  return { changes, expected, options, original, verify };
}
