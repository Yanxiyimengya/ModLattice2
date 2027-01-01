import { documentJson, pretty, validId, validNamespace, validStem } from './bedrock';
import { formats } from './compatibility/bedrock';
import { contentVersion, context, targetContext } from './compatibility/target';
import { uuid } from '../../hosts/node';
import { validateDocument } from './compatibility/write';
import { languageCatalog } from './native/languageFiles';
import { projectTypes } from './projectTypes';
import { itemDocument } from './items/presets';
import { validKey, validLocale, validTranslation } from './languages';
import { nameKey } from './localization';
import { checkBudget } from './projection';
import { atlasPath, checkPng, ensure, inventory, isObject, itemPath, languagesPath, manifestPaths,
  ownershipPath, pngPath, textOf, type NewAddon, type Settings } from './schema';
import { importFiles } from './workspace';

function newFiles(input: NewAddon) {
  const files = new Map<string, Uint8Array>();
  const check = inventory();
  const names = new Map<string, string>();
  function put(path: string, value: Uint8Array | string) {
    const bytes = typeof value === 'string' ? Buffer.from(value) : value;
    check(path, bytes.byteLength);
    files.set(path, bytes);
  }
  const version = [1, 0, 0];
  const resource = uuid();
  for (const [i, path] of manifestPaths.entries()) {
    put(path, pretty({
      format_version: formats.manifest,
      header: {
        name: input.name + (i ? ' RP' : ' BP'), description: input.name, uuid: i ? resource : uuid(),
        version, min_engine_version: contentVersion(input.version).split('.').map(Number)
      },
      modules: [{ type: i ? 'resources' : 'data', uuid: uuid(), version }],
      ...(!i ? { dependencies: [{ uuid: resource, version }] } : {})
    }));
  }
  const textureData: Record<string, { textures: string }> = Object.create(null);
  const bindings: { key: string; atlas: string; texture: string }[] = [];
  for (const { key, path, png, name } of input.textures ?? []) {
    ensure(validStem(key) && !Object.hasOwn(textureData, key) && pngPath.test('RP/' + path), 'texture', path);
    put('RP/' + path, png);
    if (name) names.set('RP/' + path, name);
    const texture = path.slice(0, -4);
    textureData[key] = { textures: texture };
    bindings.push({ key, atlas: atlasPath, texture });
  }
  if (bindings.length) {
    put(atlasPath, pretty({ resource_pack_name: input.name, texture_name: 'atlas.items', texture_data: textureData }));
    files.set(ownershipPath, Buffer.from(pretty({ version: 1, bindings })));
  }
  const languages = new Map<string, string[]>();
  for (const item of input.items ?? []) {
    ensure(validId(item.key) && Object.hasOwn(textureData, item.icon), 'item', item.key);
    const key = nameKey({ kind: 'item', id: item.key });
    const translations = item.translations ?? { en_US: item.name };
    ensure(validKey(key) && Object.hasOwn(translations, 'en_US'), 'translation', key);
    for (const [locale, value] of Object.entries(translations)) {
      ensure(validLocale(locale) && validTranslation(value) && value.trim(), 'translation', locale);
      if (!languages.has(locale)) languages.set(locale, []);
      languages.get(locale)!.push(key + '=' + value + '\n');
    }
    const doc = itemDocument(context(input.version), item.key, key);
    const components = doc['minecraft:item'].components;
    components['minecraft:icon'] = { textures: { default: item.icon } };
    components['minecraft:max_stack_size'] = item.maxStackSize ?? 64;
    const path = 'BP/items/' + item.key.split(':')[1] + '.json';
    put(path, pretty(doc));
    names.set(path, item.name);
  }
  if (languages.size) {
    put(languagesPath, pretty([...languages.keys()]));
    for (const [locale, lines] of languages) put('RP/texts/' + locale + '.lang', lines.join(''));
  }
  return { files, names };
}

// The narrow creation API validates its declared inventory. The same directory codec
// used by desktop sessions owns the actual persistent records and their projection.
async function create(root: string, settings: Settings, files: ReadonlyMap<string, Uint8Array>, names = new Map<string, string>()) {
  const { name, namespace, version } = settings;
  ensure(validNamespace(namespace) && name.trim() && targetContext(version).known, 'settings');
  checkBudget(files);
  ensure(manifestPaths.every(path => files.has(path)), 'manifest');
  const keys = new Set<string>();
  const input = new Map<string, Uint8Array>();
  for (const [path, data] of files) {
    ensure(data instanceof Uint8Array && !input.has(path), 'input', path);
    const bytes = Uint8Array.from(data);
    input.set(path, bytes);
    if (path.endsWith('.png')) { checkPng(bytes, path); continue; }
    const text = textOf(bytes);
    if (!path.endsWith('.json')) continue;
    const value: unknown = documentJson(path, text);
    if (itemPath.test(path)) {
      ensure(isObject(value) && isObject(value['minecraft:item']), 'item', path);
      const { description, components = {} } = value['minecraft:item'];
      ensure(isObject(description) && typeof description.identifier === 'string' &&
        validId(description.identifier) && !keys.has(description.identifier) && isObject(components), 'item', path);
      keys.add(description.identifier);
      validateDocument('item', value, { version }, undefined, undefined, path);
    } else if (path === atlasPath) {
      ensure(isObject(value) && isObject(value.texture_data), 'atlas', path);
    } else if (path === languagesPath) {
      ensure(languageCatalog(value) && value.includes('en_US') &&
        value.every(locale => files.has('RP/texts/' + locale + '.lang')), 'languages', path);
    } else if (manifestPaths.includes(path)) {
      ensure(isObject(value) && isObject(value.header) && Array.isArray(value.modules) &&
        value.modules.some(mod => isObject(mod) && mod.type === (path.startsWith('BP/') ? 'data' : 'resources')),
      'manifest', path);
    }
  }
  return importFiles(root, { name, namespace, version, type: projectTypes.addon, metadataHash: null,
    path: '', kind: 'island', platform: 'bedrock' }, input, names);
}

export async function importBedrockProject(root: string, settings: Settings, files: ReadonlyMap<string, Uint8Array>) {
  return create(root, settings, files);
}

export async function createBedrockProject(root: string, settings: NewAddon) {
  const { files, names } = newFiles(settings);
  return create(root, settings, files, names);
}
