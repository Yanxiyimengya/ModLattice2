import { LocatedError } from '../../diagnostics/issue';
import { read } from '../../serialization/values';
import { contentVersion, targetContext, context, requireAllowed, type TargetLike, type Target } from './compatibility/target';
import { itemDocument, type ItemPreset, type ArmorPiece } from './items/presets';
import { capability, formats } from './compatibility/bedrock';
import { msg, failure, type Text, type Message } from '../../i18n';
import { applyEdits, findNodeAtLocation, modify, parseTree, createScanner, type Node, type ParseError } from 'jsonc-parser';
import type { FeatureType } from './native/registry';
import { isNative } from './native/registry';
import {originalInfo} from './native/original';
import { nativeContent } from './native/presets';
import {packVersion,validUUID} from './native/manifest';
import type { Algorithm, Dimensions } from '../../texture';
import { entityDocument,presets,vanillaIdentifier,root as entityRoot,type SideFile,type Preset as EntityPreset } from './entities/schema';
import { particleDocument } from './particles/document';
import { initialTrade, importText } from './trade/source';
import {overrideDecision,overrideSource} from './items/overrides';
import { recipeDraft, recipeDocument, type Preset } from './recipes/presets';

import { extensions, isMotion, isController, resourceDecision, type MotionKind, type Asset, type Content, type Kind, type Roots } from './compatibility/resources';
export * from './compatibility/resources';
export const particleMaterials = ['particles_alpha', 'particles_blend', 'particles_add', 'particles_opaque'] as const;

export interface Entry {
  virtualPath?: string;
  biomeAsset?:import('./native/biomeDocument').BiomeAsset;
  uiNamespace?:string;
  uiControls?:string[];
  nativeIds?: string[];
  subpack?:import('./native/subpacks').SubpackFile;
  biomeTags?: string[];
  nativeRoot?: string;
  nativeLinks?: import('./native/links').NativeLink[];
  structure?: {size:number[]; palette:number; entities:number; connectors:number};
  path: string;
  kind: Kind;
  /** Resolved UI text. Never use this as a reference or a translation value. */
  label: string;
  editorName?: string;
  gameName?: string;
  /** Search only. These strings must never resolve as native aliases. */
  searchNames?: string[];
  id?: string;
  icon?: string;
  itemTags?: string[];
  format?: string;
  issue?: Text;
  translation?: string;
  literal?: boolean;
  hash?: string;
  geometry?: string[];
  animations?: string[];
  controllers?: string[];
  /** Consumers keep their own short-name scope, even for shared controllers. */
  animationOwner?: import('./controllers/binding').Owner;
  animationBones?: Record<string, string[]>;
  controllerAliases?: Record<string,string[]>;
  controllerEffects?:Record<string,Record<string,string[]>>;
  animationEvents?: Record<string, string[]>;
  animationRefs?: Record<string, string>;
  animationTriggers?: Record<string, import('./animationLinks').AnimationTrigger | 'custom'>;
  particleTexture?: string;
  particleRefs?: string[];
  models?: Record<string, import('./blocks/materials').ModelInfo>;
  modelBindings?:{geometry:string[];textures:Record<string,string>};
  blockWater?:boolean;
  blockPlacement?:{states:string[];offset:number};
  blockStates?: import('./compatibility/blockStates').BlockState[];
  /** A default icon does not imply that an empty state compound is placeable. */
  blockDynamic?: boolean;
  blockModels?: string[];
  lootRefs?: string[];
  relatedName?: string;
  tradeRefs?: string[];
  // Static appearance only. Exclude unrelated components and permutations from icon dependencies.
  blockVisual?: Record<string, unknown>;
  entityPart?: { kind:SideFile; id:string };
  renderIds?:string[];
  attachableId?:string;
  soundIds?:string[];
  namedSoundIds?:string[];
  blockSoundIds?:string[];
  clientModel?: { identifier: string; texture: string; geometry: string };
  defaultMaterial?: string;
  generatedFor?: string;
  attachment?: { items: string[]; texture: string; geometry: string };
}
export interface ImportOptions {
  kind: Asset;
  folder: string;
  scale?: number;
  algorithm?: Algorithm;
  preview?: string;
  loop?: boolean;
}
export interface ImportRule extends ImportOptions {
  batch?: string;
  name: string;
  source: string;
  sourceHash: string;
  originalSize?: Dimensions;
  output: string;
}
export interface Catalog {
  entries?:import('../../application/contracts').Resource[];
  commonItems?:string[];
  platforms?:import('../../application/itemTargets').PlatformEntry[];
  platformRevision?:number;
  blockedJavaProfiles?:import('../../application/itemTargets').Loader[];
  target?: Target;
  behaviorEngine?: string;
  resourceEngine?: string;
  rendering?: import('./native/renderManifest').RenderingInfo;
  subpacks?:ReturnType<typeof import('./native/subpacks').subpackInventory>;
  packIdentities?:import('./native/manifest').PackIdentity[];
  worldPacks?:import('./native/worldPacks').WorldPack[];
  indexedScript?: {entry?:string;server?:string;ui?:string};
  languages: import('./languages').LanguageTable;
  behaviorLanguages?: import('./languages').LanguageTable;
  tree: import('./folders').Tree;
  treeHash: string | null;
  treeError?: Message;
  roots: Roots;
  objects: Entry[];
  icons: Record<string, string>;
  pendingTextures?: { type: 'icon' | 'terrain'; key: string; path: string }[];
  atlasHash: string | null;
  terrain?: Record<string, string>;
  terrainVariants?: Record<string, string[]>;
  terrainHash?: string | null;
  legacyBlocks?: Record<string, unknown>;
  importsHash: string | null;
  imports: Record<string, ImportRule>;
  warnings: Text[];
}
export const maxImportGroup=32;
export const maxImportEncoded=32*1024*1024;
export interface AssetOffer {input:AssetInput;autoName:boolean}
export interface AssetInput {
  /** Supplied by the host when reviewing a new Agent texture. */
  creationScope?:'common'|'java'|'bedrock';
  batch?: string;
  displayName?: string;
  virtualParent?: string;
  /** Optional subfolder path under virtualParent (default project root). */
  virtualFolder?: string;
  treeHash?: string | null;
  options: ImportOptions;
  name: string;
  stem: string;
  data: string;
  original?: string;
  originalSize?: Dimensions;
  importsHash: string | null;
  replace?: { path: string; hash: string | null };
}
export interface CreateInput {
  particle?:{color?:string;lifetime?:number;texture?:string};
  entity?:Pick<import('../../kernel/shared').SharedFields['entity'],'health'|'movementSpeed'|'attackDamage'|'collisionWidth'|'collisionHeight'|'spawnable'>;
  creationScope?:'common'|'java'|'bedrock';
  /** Optional editor-only override, independent of localized game names. */
  displayName?: string;
  biomeProject?:boolean;
  biomeTag?:string;
  feature?: FeatureType;
  binding?: string;
  processor?: string;
  structureData?: string;
  structureFrom?: {path:string;hash:string;projection?:string;destination?:string};
  migratePointLights?: string;
  structureSize?: [number,number,number];
  generator?:import('../../worldgen/terrain').Mode;
  dimensionBounds?: [number,number];
  itemPreset?:ItemPreset;
  overrideItem?:boolean;
  armorPiece?:ArmorPiece;
  armorKit?:boolean;
  entityPreset?:EntityPreset;
  entityFiles?:Partial<Record<SideFile,string>>;
  withClient?:boolean;
  entityPart?:SideFile;
  parentHash?:string;
  recipe?: Preset;
  recipeExample?: boolean;
  virtualParent?: string;
  kind: Content | MotionKind | 'model';
  id: string;
  name: string;
  language: 'js' | 'ts';
  source?: string;
}

export { versions, targetContext, versionNumber, checkVersion } from './compatibility/target';
export function authoringContext(type: string, input: TargetLike, entry?: Entry, draft?: { format?: string; id: string; icon: string; revision: number; dirty: boolean }) {
  const target = targetContext(input);
  return {
    edition: 'Minecraft Bedrock', projectType: type, platform:target.platform, targetMinecraft: target.version, experiments:target.experiments,
    fileFormat:draft?.format ?? entry?.format,
    serverApiBaseline: target.server ?? null, rulesAvailable: target.known,
    activeResource: entry && { type: entry.kind, path: entry.path, identifier: entry.id, ...draft },
  };
}

export const validNamespace = (name: string) => name !== 'minecraft' && /^[a-z][a-z0-9_.-]{0,63}$/.test(name);
export const validId = (id: string) => /^(?!minecraft:)[a-z][a-z0-9_.-]*:[a-z0-9_][a-z0-9_.-]*$/.test(id);
export const validStem = (name: string) => /^[a-z0-9_][a-z0-9_.-]{0,119}$/.test(name);
export const validControllerId = (id: string) => /^controller\.animation\.[a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*$/.test(id);
export const validAnimationId = (id: string) => /^animation\.[a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*$/.test(id);
export const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export const pretty = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
// The scanner's comment token value can include an adjacent character.
// Use the actual source range so UTF-16 edit positions and CRLF stay exact.
export function maskComments(text:string) {
  if (!text.includes('/')) return text;
  const scanner=createScanner(text),parts:string[]=[];
  let offset=0;
  while (scanner.getPosition()<text.length) {
    scanner.scan();
    const at=scanner.getTokenOffset();
    if (text[at]!=='/' || (text[at+1]!=='/' && text[at+1]!=='*')) continue;
    parts.push(text.slice(offset,at),text.slice(at,scanner.getPosition()).replace(/[^\r\n]/g,' '));
    offset=scanner.getPosition();
  }
  return offset ? parts.join('')+text.slice(offset) : text;
}
function checkedJson(text:string,comments:boolean,expected?:ReadonlySet<string>) {
  const source = text.replace(/^\uFEFF/, '');
  const errors: ParseError[] = [];
  const tree = parseTree(source, errors, { disallowComments: !comments });
  function invalid(code: 'errors.invalidJson' | 'errors.duplicateJson', offset: number) {
    const lines = text.slice(0, text.length - source.length + offset).split(/\r\n?|\n/);
    return new LocatedError(msg(code), { code, line: lines.length, column: lines[lines.length - 1].length + 1 });
  }
  if (!tree || errors.length) throw invalid('errors.invalidJson', errors[0]?.offset ?? 0);
  function visit(node: Node) {
    if (node.type === 'object') {
      const keys = new Set<string>();
      for (const property of node.children ?? []) {
        const key = property.children![0];
        if (keys.has(key.value)) throw invalid('errors.duplicateJson', key.offset);
        keys.add(key.value);
      }
    }
    node.children?.forEach(visit);
  }
  visit(tree);
  const body=comments?maskComments(source):source;
  const doc=JSON.parse(body);
  if (expected && body!==source && (!object(doc) || !Object.keys(doc).some(k=>expected.has(k))))
    throw invalid('errors.invalidJson', tree.offset);
  return doc;
}
export const strictJson=(text:string)=>checkedJson(text,false);

// Pinned retail examples include comments in these specific resource families.
// Editing before a file has a path (import, domain tool) still checks its root.
// Manifests, settings and generated sidecars continue to use strict JSON.
const commentedRoots=new Map(Object.entries({
  items:'minecraft:item',entities:'minecraft:entity',entity:'minecraft:client_entity',spawn_rules:'minecraft:spawn_rules',
  loot_tables:'pools',trading:'tiers',render_controllers:'render_controllers',
  animations:'animations',animation_controllers:'animation_controllers',particles:'particle_effect',
}).map(([dir,key])=>[dir,new Set([key])]));
const allowedRoots=new Set([...commentedRoots.values()].flatMap(keys=>[...keys]));
const primary=(path:string)=>path.replace(/^(?:[^/]+\/)?subpacks\/[^/]+\//,'');
const rootsFor=(path:string)=>{
  // Prefer a native top-level directory over the optional pack prefix.
  // loot_tables/entities/x.json and BP/loot_tables/entities/x.json are identical.
  const match=/^(?:[^/]+\/)??(items|entities|entity|spawn_rules|loot_tables|trading|render_controllers|animations|animation_controllers|particles)\/.+\.json$/i.exec(path);
  return match?commentedRoots.get(match[1].toLowerCase()):undefined;
};
export const resourceJson=(text:string)=>checkedJson(text,true,allowedRoots);
export const documentComments=(path:string)=>commentsIn(primary(path)) || !!rootsFor(primary(path));
const commentsIn=(path:string)=>/(?:^|\/)(?:biomes_client|flipbook_textures|_ui_defs|_global_variables)\.json$/i.test(path)
  || /^(?:[^/]+\/)?textures\/(?:item|terrain)_texture\.json$/i.test(path)
  || /^(?:[^/]+\/)?ui\/.+\.json$/i.test(path) || /^(?:[^/]+\/)?textures\/ui\/.+\.json$/i.test(path);
export function documentJson(path:string,text:string) {
  if (!path) return resourceJson(text);
  const name=primary(path);
  const roots=rootsFor(name);
  return checkedJson(text,!!roots || commentsIn(name),roots);
}

// jsonc-parser's last-element removal assumes whitespace before ']'. In a
// compact array it can leave the last character of the removed value behind.
// Work from exact token boundaries, retaining comments outside the element.
function removeElement(text:string,keys:(string|number)[],key:string|number) {
  const tree=parseTree(text);
  const parent=tree && findNodeAtLocation(tree,keys.slice(0,-1));
  const list=parent?.children;
  if (!list || parent?.type!==(typeof key==='number'?'array':'object')) throw failure('errors.fieldStructure');
  const index=typeof key==='number'?key:list.findIndex(p=>p.children?.[0]?.value===key);
  const item=list[index];
  if (!item) throw failure('errors.fieldStructure');
  const end=item.offset+item.length;
  if (list.length===1) {
    const gap=text.slice(parent.offset+1,item.offset)+text.slice(end,parent.offset+parent.length-1);
    return gap.includes('/')?text.slice(0,item.offset)+text.slice(end):
      text.slice(0,parent.offset+1)+text.slice(parent.offset+parent.length-1);
  }
  const left=index?list[index-1]:item,right=index?item:list[1];
  const from=left.offset+left.length,to=right.offset;
  const gap=text.slice(from,to),comma=maskComments(gap).indexOf(',');
  if (comma<0) throw failure('errors.fieldStructure');
  let keep=gap.includes('/')?gap.slice(0,comma)+gap.slice(comma+1):'';
  if (typeof key==='string' && index && keep)
    keep=/^[ \t]*[\r\n]/.test(text.slice(end))?keep.trimEnd():keep.replace(/[ \t]+$/,'');
  return text.slice(0,index?from:item.offset)+keep+text.slice(index?end:to);
}

// jsonc-parser's object edits can consume a neighbour's comment on removal
// or move a trailing comment to the new field on insertion. For an existing
// item object, append past its comments without reformatting its other keys.
function appendItemField(text:string,keys:(string|number)[],key:string,value:unknown) {
  const parent=findNodeAtLocation(parseTree(text)!,keys.slice(0,-1));
  if (parent?.type!=='object') return;
  const last=parent.children?.at(-1);
  const end=last?last.offset+last.length:parent.offset+1;
  const close=parent.offset+parent.length-1;
  const trailing=text.slice(end,close).trimEnd();
  const multiline=text.slice(parent.offset,close).includes('\n');
  const indentAt=(pos:number)=>text.slice(text.lastIndexOf('\n',pos)+1,pos).match(/^[\t ]*/)![0];
  const step=/\n\t/.test(text)?'\t':'  ';
  const eol=text.includes('\r\n')?'\r\n':'\n';
  const indent=last && text.slice(parent.offset,last.offset).includes('\n')?indentAt(last.offset):indentAt(close)+step;
  const separator=multiline?eol+indent:last || trailing?' ':'';
  const literal=multiline?JSON.stringify(value,null,step).replaceAll('\n',eol+indent):JSON.stringify(value);
  return text.slice(0,end)+(last?',':'')+trailing+separator+JSON.stringify(key)+': '+literal+text.slice(end+trailing.length);
}

// Patch one path only. No implicit conversion of unrecognized component objects.
export function patch(text: string, keys: (string | number)[], value: unknown, path='') {
  const prefix = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const source = text.slice(prefix.length);
  const root=documentJson(path,source);
  let node = root;
  for (const key of keys) {
    if (node === undefined) break;
    if (!object(node) && !Array.isArray(node)) throw failure('errors.fieldStructure');
    node = Object.hasOwn(node, key) ? Reflect.get(node, key) : undefined;
  }
  if (value === node) return text;
  if (node !== undefined && value !== undefined && typeof node !== typeof value) {
    // The v2 manifest permits both numeric vectors and SemVer strings. Do not
    // relax the type guard for generic JSON fields that happen to be named version.
    const versionField=keys.length===2 && keys[0]==='header' && ['version','min_engine_version','base_game_version'].includes(String(keys[1])) ||
      keys.length===3 && ['dependencies','modules'].includes(String(keys[0])) && Number.isInteger(keys[1]) && keys[2]==='version';
    if (!versionField || root?.format_version!==2 || !validUUID(root?.header?.uuid) || !Array.isArray(root.modules) ||
        !packVersion(node) || !packVersion(value)) throw failure('errors.replaceField');
  }
  const last=keys.at(-1);
  const itemField=keys.length>3 && keys[0]==='minecraft:item' && keys[1]==='components' && typeof last==='string';
  if (value===undefined && (typeof last==='number' || itemField)) {
    const result=removeElement(source,keys,last);
    documentJson(path,result);
    return prefix+result;
  }
  if (node===undefined && itemField) {
    const result=appendItemField(source,keys,last,value);
    if (result!==undefined) {
      documentJson(path,result);
      return prefix+result;
    }
  }
  const edits = modify(source, keys, value, {
    formattingOptions: { insertSpaces: !/\n\t/.test(source), tabSize: 2, eol: source.includes('\r\n') ? '\r\n' : '\n' },
  });
  const result = applyEdits(source, edits);
  documentJson(path,result);
  return prefix + result;
}

export const menuCategories = ['construction', 'nature', 'equipment', 'items', 'none'] as const;
export function iconKey(component: unknown): string | undefined {
  const value = typeof component === 'string' ? component : read(component,'textures','default') ?? read(component,'texture');
  return typeof value === 'string' ? value : undefined;
}
export function itemTags(components: unknown): string[] {
  const tags = read(components,'minecraft:tags','tags');
  return Array.isArray(tags) ? tags.filter((v): v is string => typeof v === 'string') : [];
}
export function iconPath(component: unknown) {
  if (component === undefined || typeof component === 'string') return [];
  if (object(read(component,'textures'))) return ['textures', 'default'];
  if (typeof read(component,'texture') === 'string') return ['texture'];
  throw failure('errors.iconStructure');
}
export const validTableStem = (id: string) => id.length <= 239 && !id.endsWith('.json') &&
  id.split('/').every(p => validStem(p) && !p.endsWith('.'));
export const validLootStem = validTableStem;
type DetachedCreation=CreateInput & {source:string;kind:'item'|'block'|'recipe'|'loot'|'particle'|MotionKind};
export function detachedCreation(input:CreateInput):input is DetachedCreation {
  return input.source!==undefined && !input.overrideItem &&
    (['item','block','recipe','loot','particle'].includes(input.kind) || isMotion(input.kind));
}
export function createContent(input: CreateInput, project: TargetLike, objects?:readonly Entry[]):{path:string;text:string} {
  const ctx = context(project), target = contentVersion(ctx);
  const { kind, id, name, language, source } = input;
  const extension = extensions.find(e => e.create && e.create === kind);
  if (!extension || typeof id !== 'string' || typeof name !== 'string') throw failure('errors.contentType');
  requireAllowed(resourceDecision(ctx,kind));
  if (input.overrideItem) {
    if (kind!=='item' || source===undefined) throw failure('errors.contentType');
    requireAllowed(overrideDecision(ctx,id));
    return overrideSource(ctx,id,source,documentJson('items/override.json',source));
  }
  if (isNative(kind)) return nativeContent(kind,input,ctx,objects);
  if (detachedCreation(input)) {
    if (input.name || input.recipe || input.itemPreset || input.armorPiece || input.entityPreset ||
        input.entityFiles || input.entityPart || input.withClient) throw failure('errors.contentType');
    const info=originalInfo(input.source,input.kind);
    if (!info || info.needsPack || input.kind!=='loot' && !info.names.includes(id)) throw failure('native.importError');
    const location=createContent({...input,source:undefined},ctx);
    return {path:location.path,text:input.source};
  }
  if (source!==undefined && !['trade','script','entity'].includes(kind)) throw failure('errors.contentType');
  if (isController(kind) || kind === 'behaviorAnimation') {
    const controller = isController(kind);
    const stem = id.slice(controller ? 'controller.animation.'.length : 'animation.'.length);
    if (!(controller ? validControllerId(id) : validAnimationId(id)) || !validStem(stem))
      throw failure(controller ? 'ac.invalidId' : 'assets.invalidAnimationId');
    return {
      path: assetPath({ folder: '', kind }, stem, ''),
      text: controller
        ? pretty({ format_version: formats.controller, animation_controllers: { [id]: { initial_state: 'default', states: { default: {} } } } })
        : pretty({ format_version: formats.behaviorAnimation, animations: { [id]: { animation_length: 1, timeline: {} } } }),
    };
  }
  if (kind === 'model') {
    const stem = id.slice('geometry.'.length);
    if (!id.startsWith('geometry.') || !validStem(stem)) throw failure('errors.identifier');
    if (objects?.some(row => row.kind === kind && row.geometry?.includes(id))) throw failure('errors.idTaken');
    return {
      path: assetPath({ folder:'entity', kind }, stem, ''),
      text: pretty({ format_version:capability(context(ctx,'1.21.0'),'geometry.uv_rotation').allowed?'1.21.0':'1.12.0', 'minecraft:geometry':[{
        description:{ identifier:id, texture_width:64, texture_height:64 },
        bones:[{ name:'root', pivot:[0,0,0], cubes:[{ origin:[-4,0,-4], size:[8,8,8], uv:[0,0] }] }],
      }] }),
    };
  }
  if (kind === 'animation') {
    if (!validAnimationId(id) || !validStem(id.slice('animation.'.length))) throw failure('assets.invalidAnimationId');
    return {
      path: assetPath({ folder: '', kind }, id.slice('animation.'.length), ''),
      text: pretty({ format_version: formats.animation, animations: { [id]: { animation_length: 1, loop: false, bones: {} } } }),
    };
  }
  if (kind === 'script') {
    if (!validStem(id) || !['js', 'ts'].includes(language)) throw failure('errors.scriptName');
    return { path: 'scripts/' + id + '.' + language, text: source ?? '// ' + id + '\n' };
  }
  if (kind === 'trade') {
    if (!validTableStem(id)) throw failure('trade.invalidPath');
    const text = source === undefined ? pretty(initialTrade()) : importText(source);
    documentJson('trading/'+id+'.json',text);
    return { path:'trading/' + id + '.json', text };
  }
  if (kind === 'loot') {
    if (!validLootStem(id)) throw failure('loot.invalidPath');
    return { path: 'loot_tables/' + id + '.json', text: pretty({ pools: [{ rolls: 1, entries: [] }] }) };
  }
  const override=kind==='entity'&&source!==undefined&&vanillaIdentifier(id);
  if (!override && (!validId(id) || !validNamespace(id.split(':')[0]) || !validStem(id.split(':')[1]))) throw failure('errors.identifier');
  if (kind === 'particle') return {
    path: assetPath({ kind, folder: '' }, id.replace(':', '_'), ''),
    text: pretty(particleDocument(id,input.particle)),
  };
  if(kind==='entity'){
    if(input.entityPreset&&!presets.includes(input.entityPreset))throw failure('errors.contentType');
    const doc=entityDocument(id,target,input.entityPreset,ctx);
    if(input.entity){
      const body=doc[entityRoot],c=body.components as Record<string,unknown>;
      const {health,movementSpeed,attackDamage,collisionWidth,collisionHeight,spawnable}=input.entity;
      if(health!==undefined)c['minecraft:health']={value:health,max:health};
      if(movementSpeed!==undefined)c['minecraft:movement']={value:movementSpeed};
      if(attackDamage!==undefined)c['minecraft:attack']={damage:attackDamage};
      if(collisionWidth!==undefined||collisionHeight!==undefined)
        c['minecraft:collision_box']={width:collisionWidth??.65,height:collisionHeight??1};
      if(spawnable!==undefined)body.description.is_spawnable=spawnable;
    }
    const text=source??pretty(doc);
    if(resourceJson(text)?.[entityRoot]?.description?.identifier!==id)throw failure('mob.pair');
    return {path:'entities/'+id.replace(':','_')+'.json',text};
  }
  const description = { identifier: id };
  const format = { format_version: target };
  const definitions = {
    item: kind === 'item' ? itemDocument(ctx,id,name,input.itemPreset,input.armorPiece) : undefined,
    block: { ...format, 'minecraft:block': { description: { ...description, menu_category: { category: 'construction' } }, components: {} } },
    recipe: kind === 'recipe' ? (input.recipeExample === true ? recipeDocument : recipeDraft)(id, ctx, input.recipe) : undefined,
  };
  return { path: extension.directory + '/' + id.replace(':', '_') + '.json', text: pretty(definitions[kind]) };
}

export function assetPath(options: ImportOptions | { kind: 'particle'; folder: string }, stem: string, name: string) {
  const { kind, folder } = options;
  const entry = extensions.find(e => (kind === 'particle' ? e.create : e.import) === kind && (e.pack === 'rp' || isMotion(kind)));
  const valid = kind === 'particle' ? /^[a-z0-9_][a-z0-9_.-]{0,184}$/.test(stem) : validStem(stem);
  if (!entry || !valid || typeof folder !== 'string' || (folder && !folder.split('/').every(validStem))) {
    throw failure('errors.assetName');
  }
  const extension = kind === 'texture' ? (/\.tga$/i.test(name) ? '.tga' : '.png') : kind === 'audio' ? name.slice(name.lastIndexOf('.')).toLowerCase()
    : kind === 'model' ? '.geo.json' : kind === 'particle' ? '.particle.json' : isController(kind) ? '.animation_controllers.json' : '.animation.json';
  if (kind === 'audio' && !['.ogg', '.wav'].includes(extension)) throw failure('errors.audio');
  return [entry.directory, folder, stem + extension].filter(Boolean).join('/');
}
