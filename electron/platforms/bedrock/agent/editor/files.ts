import { lstat } from 'node:fs/promises';
import { platformSummary, type CreationPolicy } from './platform';
import type { EditorFiles, ProjectSession } from '../ports';
import type { Catalog, Entry } from '../../bedrock';
import {placementInfo} from '../../native/placementRules';
import {terrainInfo} from './terrain';
import {scan} from '../../references/scan';
import {oreInfo} from '../../native/ore';
import {scatterInfo,scatterEditable,scatterActions} from '../../native/scatter';
import {recipeVariants} from '../../recipes/variants';
import { indexJson } from '../../catalog';
import { documentJson } from '../../bedrock';
import { arrayCatalog,isNative } from '../../native/registry';
import { nativeSummary } from '../../native/preview';
import {layoutActions} from '../../native/structureLayout';
import {linkedPack,manifestRole} from '../../native/packEdits';
import {packVersion} from '../../native/manifest';
import {declarations} from '../../native/subpacks';
import {scan as scanReferences} from '../../references/scan';
import {musicState,visualKinds,visualState} from '../../native/clientBiome';
import { textureMap } from '../../references/textures';
import { inspectNative } from '../../compatibility/inspect';
import { tagSummary,biomeTypes } from '../../compatibility/biomeFilters';
import { resourceDecision } from '../../compatibility/resources';
import { display } from '../../../../i18n';
import { zh } from '../../../../i18n/agent';
import { projectFile, readBytes } from '../../../../files';
import { maxAssetBytes } from '../../../../texture';
import { projectPath, projectText, publicName, textLimit } from '../content';
import {inlinePreview,imageHash,previewReceipt,maxPngBytes,type VisualContext} from '../../../../agent/providers/image';
import {materialPreview} from './assetFormats';
import { nativeNote } from '../../../../agent/tasks';
import type { InputFile } from '../contract';
import { canonical, bytes, check, clean, codeOf, digest, noSecrets, object, safeResult, type Dict, type Json } from '../../../../agent/node/data';
import type { Identity, Invocation, ReadTool } from '../../../../agent/core/protocol';
import { choice, int, shape, str } from '../../../../agent/core/schema';
import type { DocumentList, LiveDocument, Reference } from '../../../../agent/protocol';
import { inspectModel } from './bedrock';
import { filters, listing, listInput, lineInput, readRange, scopeFilter, search, searchInput } from '../../../../agent/local/explore';
import { checkedText, diff, excerpt, prefix } from '../../../../agent/local/text';
import type { DocumentRPC } from './workspace';
import { address,library,type LibraryCatalog } from './library';

type Source = Pick<EditorFiles, 'listResources' | 'readDocument' | 'references'>;
const safePath = (path: string) => {
  try {
    noSecrets(path);
    return projectText(path);
  } catch {
    return false;
  }
};

const visiblePath = (p:string) => safePath(p) || (/\.(png|tga|jpe?g|ogg|wav|mp3)$/i.test(p) && projectPath(p));
function totals(paths:string[]) {
  const text=paths.filter(projectText).length;
  return {total:paths.length,text,assets:paths.length-text};
}
function checkTextPath(path:string) {
  check(path, 'not_found');
  noSecrets(path);
  check(projectPath(path), 'denied');
  check(projectText(path), 'wrong_resource');
}
function diagnostics(value: LiveDocument['diagnostics']) {
  if (!value) return;
  const { issues = [], ...counts } = value;
  return { ...counts, issues:issues.slice(0,3).flatMap(({line,severity,message}) => {
    if (/(?:[a-z]:[\\/]|\\\\|file:\/|\/(?:home|users|tmp|var|etc)\/)/i.test(message)) return [];
    noSecrets(message);
    return [{line,severity,message:prefix(clean(message),160,s=>s.length)}];
  }) };
}
function selection(raw:string,{ start,end,firstLine,lastLine }: NonNullable<LiveDocument['selection']>) {
  check([start,end,firstLine,lastLine].every(Number.isSafeInteger) && start>=0 && end>=start && end<=raw.length,'conflict');
  const part = raw.slice(start,end).replace(/\r\n?/g,'\n');
  return { start,end, firstLine,lastLine, unit:'original UTF-16', text:prefix(part,480,s=>s.length), truncated:part.length>480 };
}
function page<T>(rows:T[], offset:number, project:(row:T)=>Dict, limit=12) {
  check(offset<=rows.length,'bad_args');
  const items:Dict[] = [];
  for (const row of rows.slice(offset,offset+limit)) {
    const item = project(row);
    if (bytes(JSON.stringify([...items,item]))>2700) { check(items.length,'too_large'); break; }
    items.push(item);
  }
  const end=offset+items.length;
  return { items, count:rows.length, next:end<rows.length ? end:null };
}
const definitions = (entry:Entry) => [entry.id,...entry.nativeIds ?? [],...entry.animations ?? [],...entry.controllers ?? [],...entry.geometry ?? [],
  ...entry.renderIds ?? [],...entry.soundIds ?? [],...entry.namedSoundIds ?? [],...entry.blockSoundIds ?? []].filter((id):id is string=>!!id);
export function projectSummary(project:ProjectSession,catalog:LibraryCatalog,creation?:CreationPolicy,packOffset=0) {
  const info=project.project;
  const counts:Dict={};
  for (const entry of catalog.objects) if (visiblePath(entry.path)) counts[entry.kind]=Number(counts[entry.kind]??0)+1;
  const packs=catalog.roots.world?page(catalog.worldPacks??[],packOffset,p=>({id:p.id,role:p.role,
    version:p.version?.slice(0,72)??null,partner:p.partner??null})):undefined;
  return { name:info.name, namespace:info.namespace ?? null,
    ...platformSummary(info.defaultScope??'bedrock',info,creation,{
      indexedEngine:catalog.behaviorEngine??null,
      ...(catalog.indexedScript?{indexedScript:{...catalog.indexedScript,...(catalog.indexedScript.entry &&
        !safePath(catalog.indexedScript.entry)?{entry:null}:{})}}:{}),
    }),
    visibleFiles:catalog.entries ? totals(catalog.entries.filter(e=>!e.folder && visiblePath(e.path)).map(e=>e.path)) : null,
    format:'modlattice',virtualFolders:catalog.tree?.folders.length??0,counts,
    capabilities:{behavior:catalog.roots.bp!==undefined,resources:catalog.roots.rp!==undefined,world:!!catalog.roots.world},
    ...(packs?{worldPacks:packs.items,worldPackCount:packs.count,nextPack:packs.next}:{}) };
}

// Each run resolves exact, case-sensitive names through the editor's own
// resource enumeration. Never turn a model argument into a native filename.
export class ProjectFiles {
  // Only observations use this per-task cache. CAS, preflight and readback
  // always reopen the source. Overlay the current editor buffer on every hit.
  private ranges=new Map<string,Dict>();
  // Only used after current scope, index and live document checks. An excerpt
  // has no authority to replace view.read, verify, or a transaction preflight.
  private range(key:Json,compute:()=>Dict):Dict {
    const id=digest(canonical(key));
    const existing=this.ranges.get(id);
    if(existing)return {...existing,reusedRange:true};
    const result=compute();
    if(this.ranges.size>=128)this.ranges.delete(this.ranges.keys().next().value!);
    this.ranges.set(id,result);
    return result;
  }
  private diskCache=new Map<string,{key:string;disk:Awaited<ReturnType<Source['readDocument']>>}>();
  constructor(
    private api: Source,
    private project: ProjectSession,
    private identity: Identity,
    private rpc: DocumentRPC,
    private current: () => void,
    private inventory?: () => Promise<DocumentList>,
    private refresh?: () => ReturnType<EditorFiles['catalog']>,
  ) {}
  private async texts(snapshot: Json | undefined, catalog?:Catalog, task?:string) {
    const view = this.inventory ? await this.state(catalog) : undefined;
    const files = (view ? [...view.allowed] : (await this.api.listResources(this.project.id))
      .filter(row=>!row.folder).map(row=>row.path)).filter(visiblePath).sort();
    const paths=files.filter(projectText);
    this.current();
    const stamp = view?.stamp ?? digest(JSON.stringify(files)).slice(0,24);
    check(snapshot===undefined || snapshot===stamp,'conflict');
    const read = async (path:string) => {
      const prior = view?.docs.find(doc=>doc.path===path);
      // The inventory and final verify bracket this observation. Closed files
      // need no round-trip through the renderer for each individual path.
      const result = await this.read(path,task??stamp,!!view&&!prior);
      if (view) check(prior?.handle===result.live?.handle && prior?.revision===result.live?.revision,'conflict');
      return result;
    };
    const verify = async () => {
      if (view) check((await this.state(catalog)).stamp===stamp,'conflict');
    };
    return {paths, files, stamp, read, verify,library:view && library(view.source)};
  }
  private async read(path: string, observation?:string, closed=false) {
    const native = await projectFile(this.project.project.path, path);
    const stat = await lstat(native,{bigint:true});
    check(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1n, 'denied');
    check(stat.size <= BigInt(textLimit), 'too_large');
    const key=[observation,stat.dev,stat.ino,stat.birthtimeNs,stat.ctimeNs,stat.mtimeNs,stat.size].join('/');
    const cached=observation ? this.diskCache.get(path) : undefined;
    const reused=cached?.key===key;
    const disk = reused ? cached.disk : await this.api.readDocument(this.project.id, path);
    this.current();
    check(disk.kind === 'text' && disk.bytes <= textLimit, 'invalid_resource');
    const live = closed ? undefined : await this.rpc(path);
    this.current();
    check(!live || (live.path === path && !live.locked && live.disk === disk.hash), 'conflict');
    const raw = live?.text ?? disk.content;
    const text = checkedText(raw);
    if (observation && !reused && disk.bytes<=262144) {
      if (this.diskCache.size>=24) this.diskCache.delete(this.diskCache.keys().next().value!);
      this.diskCache.set(path,{key,disk});
    }
    return { text, raw, disk, live, reused, revision: live?.revision ?? 0, dirty: live?.dirty ?? false };
  }
  async source(path:string,ctx:Invocation,observation=false) {
    check(ctx.identity.actor==='editor' && ctx.identity.session===this.identity.session &&
      ctx.identity.project===this.identity.project && safePath(path),'denied');
    ctx.assertCurrent();
    const result=await this.read(path,observation?ctx.task:undefined);
    ctx.assertCurrent();
    return result;
  }
  async describe(ref: Reference, catalog: Catalog, selected?: LiveDocument): Promise<Dict> {
    const path = ref.path;
    const entry = catalog.objects.find(e => e.path === path);
    check(typeof path === 'string' && path.length <= 260 && path.split('/').every(publicName), 'denied');
    noSecrets(path);
    const active = selected?.path === path;
    check(active || entry, 'conflict');
    const kind = entry?.kind ?? path.split('.').at(-1)!;
    const view: Dict = { ...address(catalog,path), kind };
    if (entry?.id) view.identifier = entry.id.slice(0, 160);
    if (kind === 'texture' && /\.(png|tga)$/i.test(path)) {
      check(visiblePath(path), 'denied');
      return view;
    }
    checkTextPath(path);
    // A selected buffer or indexed asset is itself an authoritative path.
    const file = await this.read(active ? selected.path : entry!.path);
    const { live, text, revision, dirty, raw } = file;
    if (active) {
      check(live?.active && live.handle === selected.handle && selected.revision === revision && ref.revision === revision, 'conflict');
      if (live.inspector?.identifier) view.identifier = live.inspector.identifier.slice(0, 160);
      if (live.inspector?.icon) view.icon = live.inspector.icon.slice(0, 128);
      const summary = diagnostics(live.diagnostics ?? selected.diagnostics);
      if (summary) view.diagnostics = summary;
      if (live.semantic) view.semantic = live.semantic;
      if (selected.selection) view.selection = selection(raw, selected.selection);
    }
    Object.assign(view, { revision, dirty, length: text.length });
    if (kind==='script') view.hash=digest(text);
    // Invalid JSON should still allow questions about the selection and diagnostics.
    if (kind === 'model') {
      try {
        const model = inspectModel({ resource: path, revision, dirty, text });
        Object.assign(view, { geometries: (model.geometries as string[]).slice(0, 4), bones: model.bones, cubes: model.cubes });
        if (Array.isArray(model.legacyKeys)) Object.assign(view,{legacyKeys:model.legacyKeys.slice(0,4),localCounts:true});
        if (Array.isArray(model.meshTextures)) view.meshTextures=model.meshTextures.slice(0,16);
      } catch { view.structure = 'unavailable'; }
    } else if (/\.json$/i.test(path)) {
      try {
        const root = documentJson(path,text);
        const item = root?.['minecraft:item'];
        if (typeof root?.format_version==='string') view.format=root.format_version.slice(0,24);
        if (object(root)) view.keys = Object.keys(root).slice(0, 10).map(k => k.slice(0, 64));
        if (typeof item?.description?.identifier === 'string') view.identifier = item.description.identifier.slice(0, 128);
        if (object(item?.components)) {
          const fields=['food','cooldown','use_modifiers','use_animation'].map(k=>'minecraft:'+k);
          const facts=Object.fromEntries(fields.filter(k=>Object.hasOwn(item.components,k)).map(k=>[k,item.components[k]]));
          if (Object.keys(facts).length && bytes(JSON.stringify(facts))<=700) view.use=facts;
          view.components = Object.keys(item.components).slice(0, 12).map(k => k.slice(0, 60));
          const stack = item.components['minecraft:max_stack_size'];
          if (typeof stack === 'number' || typeof stack?.value === 'number') view.stack = stack?.value ?? stack;
        }
      } catch { view.structure = 'unavailable'; }
    }
    return safeResult(view, 8192) as Dict;
  }
  // Resolve an exact indexed texture through the native reader. The renderer's
  // thumbnail is neither a source of project bytes nor a grant to read a path.
  async texture(path: string, catalog: Catalog) {
    this.current();
    noSecrets(path);
    check(projectPath(path), 'denied');
    check(/\.(png|tga)$/i.test(path), 'wrong_resource');
    const entry = catalog.objects.find(e => e.path === path);
    check(entry, 'not_found');
    check((entry.subpack?.kind??entry.kind) === 'texture', 'wrong_resource');
    const info = await lstat(await projectFile(this.project.project.path, entry.path));
    check(info.isFile() && !info.isSymbolicLink() && info.nlink === 1, 'denied');
    return {entry,info};
  }
  async textureDigest(path:string,catalog:Catalog) {
    const {entry}=await this.texture(path,catalog);
    const raw=await readBytes(await projectFile(this.project.project.path,entry.path),maxAssetBytes);
    this.current();
    return digest(raw);
  }
  async imageRaw(path: string, catalog: Catalog) {
    const {entry,info}=await this.texture(path,catalog);
    check(info.size <= maxPngBytes, 'too_large');
    this.current();
    const disk = await this.api.readDocument(this.project.id, entry.path);
    this.current();
    check(disk.kind === 'png' && disk.dimensions, 'invalid_resource');
    check(!entry.hash || disk.hash === entry.hash, 'conflict');
    return { image:disk.content, hash:disk.hash, width:disk.dimensions.width, height:disk.dimensions.height };
  }
  async image(path:string,catalog:Catalog):Promise<import('../../../../agent/providers/image').RasterPreview&{hash:string;bytes:number}> {
    const {entry,info}=await this.texture(path,catalog);
    if(info.size>maxAssetBytes)return {hash:entry.hash??'',bytes:info.size,previewStatus:'decode_limit' as const};
    const raw=await readBytes(await projectFile(this.project.project.path,entry.path),maxAssetBytes);
    this.current();const hash=digest(raw);
    check(!entry.hash||entry.hash===hash,'conflict');
    return {hash,bytes:raw.length,...materialPreview(raw,entry.path.toLowerCase().endsWith('.tga')?'.tga':'.png')};
  }
  async open(): Promise<DocumentList> {
    this.current();
    if (this.inventory) return this.inventory();
    const active = await this.rpc();
    return { documents: active ? [active] : [] };
  }
  private async state(catalog?: Catalog) {
    const [list, latest] = await Promise.all([this.open(), this.refresh?.()]);
    this.current();
    const source = latest ?? catalog;
    check(source, 'not_ready');
    const allowed = new Set((latest?.entries ?? await this.api.listResources(this.project.id)).filter(e => !e.folder).map(e => e.path));
    const visible = (path: string) => allowed.has(path) && visiblePath(path);
    const docs = list.documents.filter(d => visible(d.path));
    const stamp = digest(JSON.stringify([this.project.id,latest?.revision,source.atlasHash,source.terrainHash,source.treeHash,
      source.pendingTextures,source.worldPacks, list.documents.map(d=>[d.handle,d.path,d.active,d.dirty,d.revision,d.locked,d.disk]),
      list.pending])).slice(0,24);
    return { source, docs, allowed, visible, stamp, list, revision: latest?.revision };
  }
  async overlay(catalog: Catalog | undefined, ctx: Pick<Invocation,'assertCurrent'>) {
    const state = await this.state(catalog);
    const { list, docs, source, stamp } = state;
    const drafts = new Map<string,{path:string; text:string; revision:number}>();
    const missing: Record<string,number> = {};
    const skip = (reason:string) => { missing[reason] = (missing[reason] ?? 0) + 1; };
    let remaining = 8 * textLimit;
    let attempted=0;
    for (const doc of list.documents) {
      if (!doc.dirty && !doc.external && !doc.saving) continue;
      ctx.assertCurrent();
      if (!docs.includes(doc) || !safePath(doc.path)) { skip('restricted'); continue; }
      if (doc.locked) { skip('locked'); continue; }
      if (++attempted > 64 || remaining <= 0) { skip('budget'); continue; }
      try {
        const { live, raw } = await this.read(doc.path);
        check(live && live.handle === doc.handle && live.revision === doc.revision &&
          live.disk === doc.disk && live.dirty === doc.dirty, 'conflict');
        remaining -= bytes(raw);
        if (remaining < 0) { skip('budget'); continue; }
        drafts.set(doc.path,{path:doc.path,text:raw,revision:live.revision});
      } catch (error) {
        if (codeOf(error) === 'scope_changed') throw error;
        skip(codeOf(error));
      }
    }
    const entries = source.objects.filter(e => state.visible(e.path)).map(entry => {
      const draft = drafts.get(entry.path);
      if (!draft || !/\.(json|mcstructure)$/i.test(entry.path) || ['config','map','packs'].includes(entry.kind)) return entry;
      // Reuse the same native indexer as buildCatalog. Never mutate the shared disk catalog.
      const next: Entry = { kind:entry.kind, path:entry.path, label:entry.path.split('/').at(-1)! };
      try {
        const value=documentJson(entry.path,draft.text);
        if (entry.subpack) {
          const facts=scanReferences(entry.path,source.roots,draft.text,value).variant?.facts;
          next.subpack={...entry.subpack,ids:facts?.definitions.map(d=>d.id)};
        } else indexJson(next,value);
      }
      catch { skip('unindexed'); }
      if (entry.editorName) next.label=next.editorName=entry.editorName;
      if (next.id===entry.id) next.searchNames=entry.searchNames;
      return next;
    });
    const verify = async () => {
      ctx.assertCurrent();
      check((await this.state(catalog)).stamp === stamp, 'conflict');
      ctx.assertCurrent();
    };
    return { ...state, entries, drafts, missing, verify };
  }
  async labels(catalog:Catalog, query:string) {
    const state=await this.overlay(catalog,{assertCurrent:this.current});
    const index=library(state.source);
    const paths=state.entries.filter(e=>[e.id,e.label,e.translation,index?.name(e.path),index?.address(e.path)?.resourceId,...e.searchNames??[]].some(s=>s?.toLowerCase().includes(query)));
    await state.verify();
    return new Set(paths.map(e=>e.path));
  }
  async itemLinks(path:string, ctx:Invocation, binding?:{key:string;path:string;atlasHash:string|null;draft:boolean}) {
    const state=await this.overlay(undefined,ctx);
    const entry=state.source.objects.find(e=>e.kind==='item' && e.path===path);
    check(entry && state.visible(path) && !Object.keys(state.missing).length,'partial_scan');
    const drafts=[...state.drafts.values()].map(({path,text})=>({path,text}));
    const paths=[path];
    if (binding) {
      const icons=binding.draft ? textureMap(state.source,'icon') : state.source.icons;
      check(state.visible(binding.path) && icons[binding.key]===binding.path &&
        state.source.atlasHash===binding.atlasHash,'verification_failed');
      paths.push(binding.path);
    }
    const report=await this.api.references(this.project.id,{paths,drafts});
    await state.verify();
    check(!report.issues.some(i=>i.path===path),'invalid_resource');
    // Resolve the complete route in the native graph, including the texture
    // at the other end of the atlas, not just an identically named key.
    if (binding) check(report.users.some(u=>u.path===path && u.target.path===binding.path &&
      u.via.some(d=>d.type==='icon' && d.id===binding.key)),'verification_failed');
    return { entry, catalog:state.source, dependencies:report.dependencies, incomplete:report.issues.length>0,
      consumers:report.users.length, dynamic:report.dynamic.length, documents:state.list };
  }
  private async inspect(path: string, catalog: Catalog, ctx: Invocation, terrainOffset=0): Promise<Dict> {
    check(safePath(path), 'denied');
    const { live, raw, text, revision, dirty } = await this.read(path);
    ctx.assertCurrent();
    const entry = catalog.objects.find(e => e.path === path);
    const target = this.project.project;
    const effective=entry?.subpack?.kind??entry?.kind;
    const result: Dict = { path, kind: effective ?? 'text', hash:digest(text), revision, dirty, target:target.version,
      ...(entry?.subpack?{subpack:entry.subpack.folder,base:entry.subpack.base,replaces:entry.subpack.replaces}:{}),
      source:live ? 'open' : 'disk', length:text.length, diagnostics:diagnostics(live?.diagnostics) ?? null,
      languageStatus: live ? live.diagnostics ? 'current' : 'pending_or_unsupported' : 'not_open' };
    if (live?.active) {
      result.semantic = live.semantic ?? null;
      if (live.selection) result.selection = selection(raw,live.selection);
    }
    if (entry) {
      const decision = resourceDecision(target,effective!);
      result.resource = { status:decision.status, allowed:decision.allowed,
        reason:decision.reason ? display(decision.reason) : null, source:decision.source ?? null };
    }
    if (entry?.kind==='function') result.preview={...nativeSummary('function',text)};
    if (/\.(json|mcstructure)$/i.test(path)) {
      let parsed;
      try { parsed = documentJson(path,text); } catch { result.structure = 'invalid_json'; return result; }
      const root:Dict|undefined=object(parsed)?parsed:undefined;
      if (root || arrayCatalog(effective) && Array.isArray(parsed)) {
        result.format = typeof root?.format_version === 'string' ? root.format_version : null;
        const kind = /(^|\/)manifest\.json$/i.test(path) ? 'manifest' : entry?.subpack?.kind??entry?.kind;
        const terrain=root && terrainInfo(kind,root,target,terrainOffset);
        if (terrain) result.terrain=terrain;
        if ((kind==='feature' || kind==='featureRule') && root) {
          const placement=placementInfo(root,target,catalog.objects);
          if (placement) result.placement={weighted:placement.weighted,weightedSupported:placement.supported,
            older:placement.older,total:placement.items.length,items:placement.items.slice(0,10).map(
              ({index,id,weight,share,known,selected,removable,nameEditable,single})=>({index,id:id.slice(0,255),
                weight,share,removable,nameEditable,single,selectedJson:JSON.stringify(selected).slice(0,512),
                states:known?.slice(0,8).map(({name,values})=>({name,values:values.slice(0,16)}))??null})),
            conditions:placement.active.map(({key,face,value})=>({key,...face?{face}:{},valueJson:JSON.stringify(value).slice(0,400)}))};
          const ore=oreInfo(root);
          if (ore) result.ore={...ore,total:ore.rows.length,rows:ore.rows.slice(0,12).map(
            ({index,place,replace,unrestricted,shadows,covered,editable,removable})=>({index,place:place.slice(0,255),
              replace:replace.slice(0,12).map(b=>b.slice(0,255)),targets:replace.length,unrestricted,editable,removable,
              ...(shadows===undefined?{}:{maskedBy:shadows}),overlap:covered.length}))};
          const state=scatterInfo(root,target);
          if (state) result.scatter={...state,actions:scatterActions.filter(k=>scatterEditable(root,state,k))};
        }
        if (kind==='recipe' && root) result.recipeVariants=recipeVariants(root,target).map(g=>({
          raw:g.raw,flat:g.flat,proof:g.proof,count:g.paths.length,paths:g.paths.slice(0,8)
        }));
        if (kind==='clientBiome') {
          const music=musicState(root,target);
          result.biomeMusic={mode:music.mode,key:music.key?.slice(0,180)??null,format:music.format,
            allowed:music.check.allowed,upgrade:music.upgrade,legacyAudio:music.legacyAudio,volume:typeof music.volume==='number'&&Number.isFinite(music.volume)?music.volume:null,
            underwater:typeof music.underwater==='boolean'?music.underwater:null};
        }
        if (kind==='clientBiome') result.visualBindings=visualKinds.map(kind=>{
          const state=visualState(root,target,kind);
          return {kind,current:state.current?.slice(0,180)??null,allowed:state.check.allowed,removable:state.removable,
            format:state.format,upgrade:state.upgrade,qualify:state.qualify?.slice(0,180)??null,legacyChanceRequired:state.sound!==null};
        });
        if (entry && !['config','map','packs'].includes(entry.kind)) {
          const native:Entry = {path,kind:effective!,label:entry.label};
          try {
            indexJson(native,parsed,entry.subpack?.relative);
            result.identifier=native.id?.slice(0,128) ?? null;
            if (native.structure) result.structure={...native.structure,encoding:'little-endian NBT',
              layoutActions:root?.layout?layoutActions.filter(op=>!(/connector/i.test(op))||resourceDecision(target,'jigsaw').allowed):
                root?.layers?['fill','state','water',...(root.resizable?['resize']:[])]:[],
              editable:['/palette/i/name','/layers/layer/index',
                ...(resourceDecision(target,'jigsaw').allowed?['/connectors/i/{name,target,target_pool,final_state}']:[]),
                '/loot/i',...(root?.actors?['/actors/i/{position/axis,rotation/axis,customName}','/actors/i/identifier (simple only)']:[]),
                ...(root?.blockEntities?['/blockEntities/i/customName (existing containers only)']:[])],
              index:'(x * sizeY + y) * sizeZ + z',protectedCells:Array.isArray(root?.protected)?root.protected.length:0};
            const links=native.kind==='block'?scan(path,catalog.roots,text,parsed).uses
              .filter(l=>l.type==='voxelShape'||l.type==='culling'||l.type==='blockSound'):native.nativeLinks;
            if (links) result.links=links.slice(0,12).map(l=>{
              // The replacement picker uses bare vanilla names. Keep its lookup ID
              // and the on-disk token separate, including namespaced custom biomes.
              const id=l.type==='biome' && l.field.includes('minecraft:replace_biomes')
                ? l.id.replace(/^minecraft:/,'') : l.id;
              return {type:l.type,id:id.slice(0,128),...(id!==l.id?{nativeId:l.id.slice(0,128)}:{}),
                field:l.field.join('/').slice(0,160)};
            });
            if (isNative(native.kind)) {
              const preview=nativeSummary(native.kind,parsed);
              result.preview={...preview,weights:preview.weights.slice(0,6),colors:preview.colors.slice(0,6),
                values:preview.values.slice(0,8),truncated:preview.weights.length>6 || preview.colors.length>6 || preview.values.length>8};
            }
            result.definitions=[...new Set(definitions(native))].slice(0,8).map(id=>id.slice(0,128));
            if (entry.kind==='item' && root) {
              result.icon=native.icon?.slice(0,128) ?? null;
              const item=root['minecraft:item'];
              if (object(item) && object(item.components)) {
                result.components=Object.keys(item.components).slice(0,20).map(k=>k.slice(0,96));
                const stack=item.components['minecraft:max_stack_size'];
                result.stack=typeof stack==='number' ? stack : object(stack) && typeof stack.value==='number' ? stack.value : null;
              }
            }
          } catch { result.structure='unindexed'; }
        }
        if (kind === 'manifest' && root) {
          const deps = Array.isArray(root.dependencies) ? root.dependencies : [];
          result.modules = deps.filter(object).filter(d=>typeof d.module_name === 'string').slice(0,16)
            .map(d=>({ name:String(d.module_name).slice(0,100),version:String(d.version).slice(0,40) }));
          result.engine = object(root.header) ? packVersion(root.header.min_engine_version)??null : null;
          if (manifestRole(path,catalog.roots) && object(root.header)) {
            if (manifestRole(path,catalog.roots)==='rp') result.subpacks=declarations(root).slice(0,40).map(row=>{
              const found=catalog.subpacks?.find(r=>r.folder===row.folder_name);
              return {folder:row.folder_name.slice(0,100),name:clean(String(row.name)).slice(0,160),memoryTier:row.memory_tier??null,
                files:found?.files??0,overrides:found?.overrides??0};
            });
            result.packVersion=packVersion(root.header.version)?.slice(0,80)??null;
            const link=linkedPack(root,catalog.packIdentities?.find(p=>p.path!==path));
            if (link && projectPath(link.path)) result.linkedPack={path:link.path,index:link.index,
              current:link.current?.slice(0,80)??null,expected:link.version.slice(0,80),matched:link.matched};
          }
        }
        if (kind) {
          const issues = inspectNative(kind, parsed, target, catalog.behaviorEngine,entry?.subpack?.relative??path);
          result.compatibility = { count: issues.length, errors: issues.filter(i=>i.level==='error').length,
            issues:issues.slice(0,5).map(i=>({ path:i.path.join('/').slice(0,200), code:i.code, level:i.level,
              message: clean(display(i.message)).slice(0,200) })) };
        }
      }
    }
    return result;
  }
  tools(files: InputFile[], catalog?:Catalog, images: string[] = [],visual?:VisualContext,creation?:CreationPolicy): ReadTool[] {
    const guard = (ctx: Invocation) => {
      ctx.assertCurrent();
      this.current();
      const who = ctx.identity;
      check(who.actor === 'editor' && who.actor === this.identity.actor && who.session === this.identity.session &&
        who.project === this.identity.project, 'scope_changed');
    };
    const range = { offset: int(0, textLimit), query: str(128) };
    const paging = {offset:int(0,30000),snapshot:str(24)};
    const layout={layout:choice('library','native')};
    return [
      {
        name:'workspace_status', version:'3', access:'read',
        description:'Project authoring mode, default targets, resource counts, drafts (offset), world packs (packOffset). Page with snapshot.',
        input:shape({...paging,packOffset:int(0,30000)},[]), tags:zh['agent.tags.workspace'].split(' '),
        run:async ({ offset=0, packOffset=0, snapshot },ctx) => {
          guard(ctx);
          const { source, docs, stamp, list, revision } = await this.state(catalog);
          guard(ctx);
          check(snapshot === undefined || snapshot === stamp,'conflict');
          const {items,...more}=page(docs,Number(offset), d=>({
            ...address(source,d.path), active:d.active, dirty:d.dirty, revision:d.revision, locked:d.locked, saving:!!d.saving,
            external:!!d.external, readOnly:!!d.readOnly, diagnostics:d.diagnostics ?
              {errors:d.diagnostics.errors,warnings:d.diagnostics.warnings} : null
          }));
          check(!packOffset||source.roots.world,'bad_args');
          return { ...projectSummary(this.project,source,creation,Number(packOffset)),snapshot:stamp, indexRevision:revision ?? null,
            pending:list.pending ? {...list.pending}:null, documents:items,...more, incomplete:docs.length!==list.documents.length };
        },
      },
      {
        name:'document_inspect', version:'2', access:'read',
        description:'Inspect current or named document, selection, diagnostics, compatibility and modules. Page world filters with terrainOffset.',
        tags:zh['agent.tags.document'].split(' '), input:shape({path:str(260),snapshot:str(24),terrainOffset:int(0,65535)},[]),
        run:async ({path,snapshot,terrainOffset},ctx) => {
          guard(ctx);
          const state=await this.state(catalog);
          check(snapshot===undefined || snapshot===state.stamp,'conflict');
          const p=String(path ?? state.docs.find(d=>d.active)?.path ?? '');
          checkTextPath(p);
          check(state.visible(p),'not_found');
          const result=await this.inspect(p,state.source,ctx,Number(terrainOffset??0));
          check((await this.state(catalog)).stamp===state.stamp,'conflict');
          guard(ctx);
          return { ...result, snapshot:state.stamp };
        },
      },
      {
        name:'index_search', version:'3',access:'read',
        description:'Find by kind, name, virtual path, resourceId or game ID. terms ranks words. Page with offset and snapshot.',
        tags:zh['agent.tags.search'].split(' '),input:shape({query:str(220),kind:str(64),...filters,...layout,match:choice('contains','exact','terms'),...paging},[]),
        run:async (input,ctx)=>{
          const {query,kind,offset=0,snapshot,match}=input;
          const {accept}=scopeFilter(input);
          guard(ctx);
          const state=await this.overlay(catalog,ctx);
          check(snapshot===undefined || snapshot===state.stamp,'conflict');
          const q=String(query??'').toLowerCase();
          const index=input.layout==='native'?undefined:library(state.source);
          function byTexture(type:'icon'|'terrain') {
            const map=new Map<string,string[]>();
            for (const [key,path] of Object.entries(textureMap(state.source,type))) {
              if (!map.has(path)) map.set(path,[]);
              map.get(path)!.push(key);
            }
            return map;
          }
          const icons=byTexture('icon'), terrain=byTexture('terrain');
          const terms=[...new Set(q.split(/\s+/).filter(Boolean))].slice(0,12);
          const entries=state.entries.flatMap(e=>{
            const row=index?.address(e.path);
            if (!accept(row?.path??e.path) || kind && kind!==e.kind) return [];
            const fields=[row?.path,row?.resourceId,e.path,e.kind,e.label,e.translation,...e.searchNames??[],e.nativeRoot,e.subpack?.kind,...e.subpack?.ids??[],
              ...definitions(e),...(icons.get(e.path)??[]),...(terrain.get(e.path)??[])].flatMap(s=>s?[s.toLowerCase()]:[]);
            if (!q) return [{e,rank:0}];
            const score=(word:string)=>fields.reduce((n,f)=>Math.max(n,f===word?10:f.startsWith(word)?5:f.includes(word)?2:0),0);
            const rank=match==='terms'?terms.reduce((n,w)=>n+score(w),0):score(q);
            return rank && (match!=='exact'||rank===10)?[{e,rank}]:[];
          }).sort((a,b)=>b.rank-a.rank).map(row=>row.e);
          const {items,...more}=page(entries,Number(offset),e=>({
            path:e.path,...index?.address(e.path),kind:e.kind,label:e.label.slice(0,128),identifier:e.id?.slice(0,128) ?? '',
            ...(e.subpack?{subpack:e.subpack.folder,base:e.subpack.base,replaces:e.subpack.replaces,nativeKind:e.subpack.kind??null}:{}),
            ...(e.nativeRoot?{root:e.nativeRoot}:{}),
            definitions:[...new Set(e.subpack?.ids??definitions(e))].filter(s=>match==='terms'
              ? terms.some(w=>s.toLowerCase().includes(w)) : s.toLowerCase().includes(q)).slice(0,4).map(s=>s.slice(0,128)),
            ...(e.kind==='texture' ? {iconKeys:icons.get(e.path)?.filter(k=>k.length<=128).slice(0,4) ?? [],
              terrainKeys:terrain.get(e.path)?.filter(k=>k.length<=128).slice(0,4) ?? []} : {}),
            draft:state.drafts.has(e.path), revision:state.drafts.get(e.path)?.revision ?? null
          }),20);
          await state.verify();
          return {entries:items,...more,snapshot:state.stamp,incomplete:!!Object.keys(state.missing).length,skipped:state.missing};
        }
      },
      {
        name:'resource_references',access:'read',version:'2',
        description:'By resourceId, path or unique identifier. Includes drafts. Jigsaw assembly is static. Partial scans cannot prove absence.',
        tags:zh['agent.tags.relations'].split(' '),
        input:shape({ resource:str(260),definition:str(260),direction:choice('users','dependencies','mappings','issues','assembly'),...paging },['resource']),
        run:async ({resource,definition,direction='users',offset=0,snapshot},ctx)=>{
          guard(ctx);
          const state=await this.overlay(catalog,ctx);
          check(snapshot===undefined || snapshot===state.stamp,'conflict');
          const matches=state.entries.filter(e=>e.path===resource || definitions(e).includes(String(resource)));
          if (typeof resource === 'string' && /[\\/]/.test(resource)) check(projectPath(resource),'denied');
          check(matches.length, 'not_found');
          check(matches.length===1,'bad_args');
          const entry=matches[0], path=entry.path;
          noSecrets(path);
          const target=definition ?? (resource===path ? undefined:resource);
          if(target) check(definitions(entry).includes(String(target)),'not_found');
          const drafts=[...state.drafts.values()].map(({path,text})=>({path,text}));
          guard(ctx);
          const report=await this.api.references(this.project.id,{paths:[path],definition:target as string|undefined,drafts,
            assembly:direction==='assembly'});
          await state.verify();
          const users=report.users.filter(u=>safePath(u.path) && u.via.every(d=>visiblePath(d.path)));
          const dynamic=report.dynamic.filter(d=>safePath(d.path));
          const deps=report.dependencies.filter(d=>d.definitions.every(x=>visiblePath(x.path)));
          const mappings=report.mappings.filter(m=>safePath(m.path));
          const issues=report.issues.filter(i=>visiblePath(i.path));
          const incomplete=!!report.issues.length || !!Object.keys(state.missing).length || users.length!==report.users.length ||
            dynamic.length!==report.dynamic.length || mappings.length!==report.mappings.length || deps.length!==report.dependencies.length;
          const i=Number(offset);
          if (direction==='assembly') {
            check(report.assembly,'wrong_resource');
            const visible=report.assembly.rows.filter(r=>state.visible(r.source) && (!r.path || state.visible(r.path)) &&
              (!r.scope || state.visible(r.scope)));
            const {items,...more}=page(visible,i,row=>({
              ...Object.fromEntries(Object.entries(row).filter(([,v])=>v!==undefined)),
              id:row.id.slice(0,160),from:row.from.slice(0,160),
              ...(row.alias?{alias:row.alias.slice(0,160)}:{}),...(row.name?{name:row.name.slice(0,160)}:{}),
              draft:state.drafts.has(row.source)||!!row.path && state.drafts.has(row.path)||!!row.scope && state.drafts.has(row.scope),
            }));
            return safeResult({path,assembly:items,...more,staticOnly:true,snapshot:state.stamp,skipped:state.missing,
              incomplete:incomplete || report.assembly.truncated || visible.length!==report.assembly.rows.length ||
                visible.some(v=>v.status==='ambiguous' || v.status==='unresolved')},8192);
          }
          const {items,...more}=direction==='dependencies' ? page(deps,i,({use,definitions,ground})=>({
            kind:use.type,id:use.id.slice(0,160),field:use.field.join('/').slice(0,320),resolved:definitions.length,
            paths:definitions.slice(0,4).map(d=>d.path),draft:state.drafts.has(use.path),
            ...ground?{ground:{size:ground.size,requested:ground.requested,y:ground.y,primary:ground.counts??null,
              structureDraft:state.drafts.has(definitions[0].path)}}:{},
            ...(use.type==='biomeType' || use.type==='biome' && use.field.at(-1)==='value'?{
              selector:true,test:'is_biome',status:biomeTypes(this.project.project).includes(use.id)?'documented':'unknown'
            }:use.type==='biomeTag'?{selector:true,...tagSummary(this.project.project,use.id,6)}:{})
          })) : direction==='mappings' ? page(mappings,i,m=>({
            path:m.path,kind:m.type,id:m.id.slice(0,160),used:m.used,managed:m.managed??null,releasable:m.releasable??null
          })) : direction==='issues' ? page(issues,i,x=>({path:x.path,reason:clean(display(x.reason)).slice(0,220)})) :
            page(users,i,u=>({path:u.path,kind:u.kind,id:u.id.slice(0,160),field:u.field.join('/').slice(0,320),
              definition:u.target.id.slice(0,160),...(u.target.type==='biomeTag'?{selector:true}:{}),draft:!!u.draft,revision:state.drafts.get(u.path)?.revision??null,
              via:u.via.slice(0,6).map(d=>d.id.slice(0,128))}));
          return safeResult({path,[String(direction)]:items,...more,incomplete,skipped:state.missing,issueCount:issues.length,
            snapshot:state.stamp,drafts:drafts.length,dynamicCount:dynamic.length,
            dynamic:dynamic.slice(0,5).map(d=>({path:d.path,call:d.call.slice(0,150)}))},8192);
        }
      },
      {
        name: 'project_files', access: 'read', version: '2',
        description: 'Browse virtual resources. tree includes empty folders (depth 1). layout=native only for target work.',
        tags: zh['agent.tags.files'].split(' '), input:shape({...listInput,...layout},[]),
        run:async (input,ctx)=>{
          guard(ctx);
          const view=await this.texts(input.snapshot,catalog,ctx.task);
          guard(ctx);
          const index=input.layout==='native'?undefined:view.library;
          if (!index) return listing(view.files,view.stamp,input,projectText);
          const page=listing(view.files.map(p=>index.name(p)).sort(),view.stamp,input,p=>projectText(index.resolve(p)),index.folders);
          return {...page,resourceIds:(page.paths as string[]).map(p=>index.address(index.resolve(p))?.resourceId??null)};
        },
      },
      {
        name:'project_diff',access:'read',version:'1',
        description:'Compare one indexed text draft to disk. Returns a bounded changed span, hash, revision and dirty state. No edits.',
        input:shape({path:str(260),snapshot:str(24)},['path']),
        run:async ({path,snapshot},ctx)=>{
          guard(ctx);
          const view=await this.texts(snapshot,catalog,ctx.task);
          check(typeof path==='string' && view.paths.includes(path),'not_found');
          const {disk,text,dirty,revision}=await view.read(path);
          const before=checkedText(disk.content);
          const d=diff(before,text,true);
          const removed=prefix(d.removed,3200,x=>bytes(JSON.stringify(x)));
          const inserted=prefix(d.inserted,3200,x=>bytes(JSON.stringify(x)));
          await view.verify();
          guard(ctx);
          return {path,dirty,revision,hash:digest(text),diskHash:digest(before),snapshot:view.stamp,
            changed:before!==text,offset:d.offset,removed,inserted,truncated:d.removed!==removed||d.inserted!==inserted};
        },
      },
      {
        name: 'project_read', access: 'read', version: '3',
        description: 'Read drafts by resourceId or path. Use paths for ≤6 excerpts. 1-based lines, UTF-16 offset/length, literal query or JSON pointer (relative offsets). Resume with snapshot and next or nextLine. Use next on partialLine.',
        tags: zh['agent.tags.readText'].split(' '),
        input: shape({ path: str(260),paths:{type:'array',items:str(260),minItems:1,maxItems:6}, ...range, length:int(1,textLimit), ...lineInput, snapshot:str(24) }, []),
        run: async (input, ctx) => {
          const {path,paths,offset=0,query,snapshot,length}=input;
          guard(ctx);
          const view = await this.texts(snapshot,catalog,ctx.task);
          if (Array.isArray(paths)) {
            check(path===undefined && !offset && !input.pointer && !input.startLine && !input.endLine,'bad_args');
            const files:Dict[]=[],issues:Dict[]=[];
            for (const p of new Set(paths)) {
              check(typeof p==='string','bad_args');
              checkTextPath(p);
              if(!view.paths.includes(p)){issues.push({path:p,error:'not_found'});continue;}
              const {text,revision,dirty,reused}=await view.read(p);
              const hash=digest(text);
              const range=this.range([ctx.task,view.stamp,p,hash,revision,dirty,'batch',query??null,length??null],
                ()=>excerpt(text,0,query as string|undefined,1250,length===undefined?undefined:Number(length)));
              files.push({path:p,hash,revision,dirty,...(reused?{reused}:{}),...range});
              guard(ctx);
            }
            await view.verify();
            guard(ctx);
            check(files.length,'not_found');
            return {files,...(issues.length?{issues,incomplete:true}:{}),snapshot:view.stamp,unit:'normalized UTF-16'};
          }
          check(typeof path==='string','bad_args');
          checkTextPath(path);
          check(view.paths.includes(path),'not_found');
          const { text, revision, dirty,reused } = await view.read(path);
          await view.verify();
          guard(ctx);
          const hash=digest(text);
          const range=this.range([ctx.task,view.stamp,path,hash,revision,dirty,'single',offset,query??null,
            input.startLine??null,input.endLine??null,input.pointer??null,length??null],()=>readRange(text,input));
          return {path,hash,snapshot:view.stamp,revision,dirty,...(reused?{reused}:{}),unit:'normalized UTF-16',...range};
        },
      },
      {
        name:'project_search',access:'read',version:'2',
        description:'Search all drafts and files. Case-sensitive literal or JS regex. files returns first per file. Page with next as offset and snapshot. Skips mean incomplete. Use sourceSnapshot for project_read.',
        tags:zh['agent.tags.searchText'].split(' '), input:shape({...searchInput,...layout},['query']),
        run:async (input,ctx)=>{
          guard(ctx);
          const view=await this.texts(undefined,catalog,ctx.task);
          const index=input.layout==='native'?undefined:view.library;
          const result=await search(index?{...view,paths:view.paths.map(p=>index.name(p)).sort(),
            read:(path:string)=>view.read(index.resolve(path)),
            resourceId:(path:string)=>index.address(index.resolve(path))?.resourceId}:
            {...view,resourceId:(path:string)=>view.library?.address(path)?.resourceId},input,ctx);
          guard(ctx);
          return result;
        },
      },
      {
        name: 'project_image', access: 'read', version: '1',
        description: 'Load a bounded preview of an indexed project PNG or TGA for your next request. Use the exact index_search path. No need to reload editorImage.',
        tags: zh['agent.tags.images'].split(' '),
        input: shape({ path: str(260) }),
        run: async ({path},ctx) => {
          guard(ctx);
          const source = await this.refresh?.() ?? catalog;
          guard(ctx);
          check(source && typeof path === 'string', 'bad_args');
          const {hash,bytes,...preview}=await this.image(path,source);
          guard(ctx);
          return {path,kind:'image',hash,bytes,...previewReceipt(visual,preview,hash,images)};
        },
      },
      {
        name: 'attachment_read', access: 'read', version: '2',
        description: 'Look up a numbered upload. Text supports query or UTF-16 offset. Image and TGA uploads can be visually reopened. For .mcstructure only metadata is shown. Pass the id to texture_import or structureUpload in content_create.',
        tags: zh['agent.tags.attachments'].split(' '),
        input: shape({ id: int(1, 4), ...range }, ['id']),
        run: ({ id, offset = 0, query }, ctx): Json => {
          guard(ctx);
          const file = files[Number(id) - 1];
          check(file, 'not_found');
          if ('nativeData' in file) {
            check(!offset && query === undefined, 'bad_args');
            if(file.kind==='tga'){
              const raw=Buffer.from(file.nativeData,'base64');
              return {...nativeNote(file,Number(id)),...previewReceipt(visual,materialPreview(raw,'.tga'),digest(raw),images)};
            }
            return nativeNote(file,Number(id));
          }
          if ('imageIndex' in file) {
            check(!offset && query === undefined, 'bad_args');
            const source=file.originalImage?'data:image/png;base64,'+file.originalImage:images[file.imageIndex-1];
            check(source,'invalid_resource');
            const preview=inlinePreview(source);
            return {id,name:file.name,kind:'image',...previewReceipt(visual,preview,imageHash(Buffer.from(source.split(',')[1]!,'base64')),images,file.imageIndex)};
          }
          return { id, name: file.name, ...excerpt(file.text, Number(offset), query as string | undefined) };
        },
      },
    ];
  }
}
