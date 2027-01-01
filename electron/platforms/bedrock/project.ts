import { contentVersion, experimentNames, requireAdapter, targetContext, type Experiments } from './compatibility/target';
import { formats } from './compatibility/bedrock';
import { failure, diagnostic } from '../../i18n';
import { projectType, projectTypes, unspecifiedVersion } from './projectTypes';
import { scopes, validModId } from '../../application/itemTargets';
import { randomUUID } from 'node:crypto';
import { mkdir, rmdir, realpath, unlink, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { applyEdits, modify, parseTree, type Node, type ParseError } from 'jsonc-parser';
import { encodeText, metadataDirectory, metadataFolder, missing, projectFile, readDisk, safeName, sourceFolder, visibleName, writeDisk } from '../../files';
import { hideCache } from '../../cache';
import type { ProjectInfo, ProjectSettings } from '../../api';
import { pretty, validNamespace } from './bedrock';
import { isObject,read,record } from '../../serialization/values';
import { manifestRole, openPackage, type PackageSource, type ArchiveSelection } from './archive';

const manifest = 'project.json';

const isImage = (value: unknown): value is string => typeof value === 'string'
  && value.length <= 512000 && /^data:image\/png;base64,[a-z0-9+/]+=*$/i.test(value);
const isLabel = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value.length <= 255;

function flags(raw: unknown):Experiments {
  return Object.fromEntries(Object.entries(record(raw)).filter(([key,value]) =>
    Object.hasOwn(experimentNames,key) && typeof value === 'boolean'));
}
function checkSettings(settings: ProjectSettings) {
  if(settings?.defaultScope!==undefined){
    if(!scopes.includes(settings.defaultScope))throw failure('errors.project');
    if(settings.defaultScope!=='bedrock'&&(projectType(settings.type)!=='addon'||!validModId(settings.namespace??'studio')))
      throw failure('studio.sharedNamespace');
  }
  if (!settings || (settings.namespace !== undefined && !validNamespace(settings.namespace)) || !safeName(settings.name) || !isLabel(settings.kind) || !isLabel(settings.type)
    || (settings.platform !== undefined && !isLabel(settings.platform))
    || (settings.experiments !== undefined && (!settings.experiments || typeof settings.experiments !== 'object' || Array.isArray(settings.experiments)))
    || !isLabel(settings.version) || (settings.image !== undefined && !isImage(settings.image))) {
    throw failure('errors.project');
  }
}

function validateKeys(node: Node) {
  if (node.type === 'object') {
    const names = node.children?.map(property => property.children![0].value) ?? [];
    if (new Set(names).size !== names.length) throw failure('errors.projectKeys');
  }
  node.children?.forEach(validateKeys);
}

function parseMetadata(text: string) {
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors, { disallowComments: true });
  if (tree?.type !== 'object' || errors.length) throw failure('errors.projectInvalid');
  validateKeys(tree);
  const value:unknown = JSON.parse(text);
  if (!isObject(value) || value.formatVersion !== 1 || !isLabel(value.name) || !isLabel(value.type)
    || (value.namespace !== undefined && typeof value.namespace !== 'string')
    || (value.platform !== undefined && !isLabel(value.platform))
    || !isLabel(value.minecraftVersion) || (value.icon != null && typeof value.icon !== 'object')) {
    throw failure('errors.projectFormat');
  }
  return { id:value.id,name:value.name,type:value.type,minecraftVersion:value.minecraftVersion,platform:value.platform,
    namespace:value.namespace,icon:record(value.icon),experiments:value.experiments,
    defaultScope:scopes.find(scope=>scope===value.defaultScope) };
}

async function metadata(root: string) {
  try {
    const disk = await readDisk(path.join(await metadataFolder(root), manifest));
    const text = disk.content.replace(/^\uFEFF/, '');
    return { text, value: parseMetadata(text), hash: disk.hash, bom: disk.content.startsWith('\uFEFF') };
  } catch (error) {
    if (missing(error)) return null;
    throw failure('errors.projectRead');
  }
}

// The project setting supersedes the earlier language-only opt-in. Never edit language.json here.
async function projectFlags(root:string, raw:unknown) {
  const result = flags(raw);
  if (result.betaApis === undefined) try {
    const file = path.join(await metadataFolder(root),'language.json');
    const legacy = JSON.parse((await readDisk(file)).content);
    if (typeof legacy?.betaApis === 'boolean') result.betaApis = legacy.betaApis;
  } catch { /* Optional language settings do not invalidate a project. */ }
  return result;
}

// Stable output identities for templates created from ordinary worlds. Keep
// the editor's project UUID private and independent of either manifest UUID.
export async function templateIdentity(root:string) {
  const current=await metadata(root);
  const id=current?.value.id;
  return typeof id==='string' && id ? id : undefined;
}

export async function projectInfo(root: string, opening = false): Promise<ProjectInfo> {
  const base = { path: root, name: path.basename(root) || root, kind: 'island', type: projectTypes.native, version: unspecifiedVersion, metadataHash: null };
  try {
    const current = await metadata(root);
    if (!current) return base;
    const { name, type, minecraftVersion, icon } = current.value;
    return { path: root, name, type, version: minecraftVersion, platform:current.value.platform ?? 'bedrock',
      ...(current.value.defaultScope && {defaultScope:current.value.defaultScope}),
      experiments:await projectFlags(root,current.value.experiments), namespace: current.value.namespace ?? 'studio', metadataHash: current.hash,
      metadataWarning: opening ? await hideCache(root) : undefined,
      kind: isLabel(icon?.preset) ? icon.preset : 'island', image: isImage(icon?.image) ? icon.image : undefined };
  } catch (error) {
    return { ...base, metadataError: diagnostic(error) };
  }
}

export async function editProject(root: string, hash: string | null, settings: ProjectSettings): Promise<ProjectInfo> {
  checkSettings(settings);
  const existing = await metadata(root);
  const conflict = failure('errors.projectChanged');
  if ((existing?.hash ?? null) !== hash) throw conflict;
  const { name, type, version, kind, image } = settings;
  const platform = existing?.value.platform ?? 'bedrock';
  if (settings.platform !== undefined && settings.platform !== platform) throw failure('errors.project');
  requireAdapter({platform,version});
  const experiments = { ...await projectFlags(root,existing?.value.experiments), ...flags(settings.experiments) };
  const namespace = settings.namespace ?? existing?.value.namespace ?? 'studio';
  const defaultScope=settings.defaultScope??existing?.value.defaultScope;
  let text: string;
  if (existing) {
    // Patch only owned keys. Preserve plugin data, IDs and unknown numeric literals verbatim.
    text = existing.text;
    const changes: [string[], string | boolean | undefined][] = [
      [['namespace'], namespace], [['name'], name], [['type'], type], [['minecraftVersion'], version],
      [['icon', 'preset'], kind], [['icon', 'image'], image],
    ];
    for (const [name,value] of Object.entries(flags(settings.experiments))) changes.push([['experiments',name],value]);
    if(defaultScope)changes.push([['defaultScope'],defaultScope]);
    for (const [keys, value] of changes) {
      if (read(existing.value,...keys) === value) continue;
      text = applyEdits(text, modify(text, keys, value, { formattingOptions: { insertSpaces: true, tabSize: 2 } }));
    }
    parseMetadata(text);
    if (existing.bom) text = '\uFEFF' + text;
  } else {
    text = JSON.stringify({
      formatVersion: 1, id: randomUUID(), namespace, name, type, platform, defaultScope, experiments, minecraftVersion: version,
      icon: { preset: kind, image }, resources: {}, plugins: {},
    }, null, 2) + '\n';
  }
  const target = path.join(await metadataFolder(root, true), manifest);
  const result = await writeDisk(target, encodeText(manifest, text), hash);
  if (result.status === 'changed') throw conflict;
  return { path: root, metadataHash: result.hash, namespace, name, type, version, platform, experiments, kind, image,
    ...(defaultScope && {defaultScope}) };
}

export async function createProject(parent: string, settings: ProjectSettings, source?:PackageSource, selection?:ArchiveSelection) {
  const archive=typeof source==='string'?source:source?.name;
  if (selection!==undefined && !source) throw failure('errors.choosePackage');
  if(settings&&settings.defaultScope===undefined)
    settings={...settings,defaultScope:!archive&&projectType(settings.type)==='addon'?'common':'bedrock'};
  checkSettings(settings);
  requireAdapter(settings);
  if (!archive && !targetContext(settings).known) throw failure('errors.chooseVersion');
  if (!visibleName(settings.name)) throw failure('errors.projectName');
  const root = path.join(await realpath(parent), settings.name);
  const chosen=source?(await openPackage(source,selection!==undefined)).choose(selection):undefined;
  const entries=chosen?.entries??[];
  if (selection && chosen && chosen.choice.role!=='native') settings={...settings,type:projectTypes[chosen.choice.role]};
  if (archive && !/\.mcpack$/i.test(archive)) {
    const paths=new Set(entries.map(([name])=>name));
    if (/\.(?:mcworld|mctemplate)$/i.test(archive) || paths.has('level.dat')) {
      if (/\.mctemplate$/i.test(archive) && !paths.has('manifest.json')) throw failure('errors.noManifest',{prefix:''});
      settings={...settings,type:projectTypes.world};
    } else if (['native','addon'].includes(projectType(settings.type)??'') &&
        entries.filter(([p])=>/^(?:[^/]+\/)?manifest\.json$/i.test(p)).length===1) {
      const role=manifestRole(entries);
      settings={...settings,type:projectTypes[role]};
    }
  }
  if (archive && /\.mcpack$/i.test(archive)) {
    const role = manifestRole(entries);
    const selected = projectType(settings.type);
    if (selected === 'native') settings = {...settings, type:projectTypes[role]};
    else if (selected !== role) throw failure('project.packMismatch',{pack:role==='behavior'?'BP':'RP'});
  }
  await mkdir(root);
  const created = new Set([root]);
  const written: string[] = [];
  try {
    created.add(await sourceFolder(root, true));
    const packs = archive ? [] : projectType(settings.type) === 'addon' ? ['BP', 'RP']
      : projectType(settings.type) === 'behavior' ? ['BP'] : projectType(settings.type) === 'resource' ? ['RP'] : [];
    const rpId = randomUUID();
    const engine = contentVersion(settings).split('.').map(Number);
    const packVersion = [1, 0, 0];
    async function initialize(relative: string, data: string) {
      const file = await projectFile(root, relative);
      await writeFile(file, data, { flag: 'wx' });
      written.push(file);
    }
    for (const pack of packs) {
      const folder = path.join(root, pack);
      await mkdir(folder);
      created.add(folder);
      const bp = pack === 'BP';
      await initialize(pack + '/manifest.json', pretty({
        format_version: formats.manifest,
        header: { name: settings.name + ' ' + pack, description: settings.name, uuid: bp ? randomUUID() : rpId,
          version: packVersion, min_engine_version: engine },
        modules: [{ type: bp ? 'data' : 'resources', uuid: randomUUID(), version: packVersion }],
        ...(bp && packs.length === 2 ? { dependencies: [{ uuid: rpId, version: packVersion }] } : {}),
      }));
    }
    if (!archive && projectType(settings.type) === 'world') {
      await initialize('manifest.json', pretty({
        format_version: formats.manifest, header: { name: settings.name, description: settings.name, uuid: randomUUID(),
          version: packVersion, base_game_version: engine, lock_template_options: false },
        modules: [{ type: 'world_template', uuid: randomUUID(), version: packVersion }],
      }));
      await initialize('levelname.txt', settings.name);
      await initialize('world_resource_packs.json', '[]\n');
      await initialize('world_behavior_packs.json', '[]\n');
    }
    for (const [relative, data] of entries) {
      const file = await projectFile(root, relative, true);
      let dir = root;
      for (const part of relative.split('/').slice(0, -1)) {
        dir = path.join(dir, part);
        created.add(dir);
      }
      await writeFile(file, data, { flag: 'wx' });
      written.push(file);
    }
    if (selection) for (const [relative,bytes] of entries) {
      const saved=await readFile(await projectFile(root,relative));
      if (!saved.equals(bytes)) throw failure('native.archiveChanged');
    }
    return await editProject(root, null, settings);
  } catch (error) {
    // Only remove empty directories from this creation attempt.
    for (const file of written) await unlink(file).catch(() => {});
    await rmdir(path.join(root, metadataDirectory)).catch(() => {});
    for (const folder of [...created].reverse()) await rmdir(folder).catch(() => {});
    throw error;
  }
}
