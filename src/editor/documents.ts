import {put} from '../../electron/platforms/bedrock/entities/edit';
import { msg, t, display, failure, type Text } from '../../electron/i18n';
import { computed, nextTick, onBeforeUnmount, ref, shallowReactive, toRef, watch, type Ref } from 'vue';
import { marker, range, edit } from './language';
import type { Plan, Message, PreviewLine } from '../../electron/language/protocol';
import { supported } from '../../electron/platforms/bedrock/language/patterns';
import type { editor, IDisposable, IRange } from 'monaco-editor';
import type { DiskFile, Theme } from '../../electron/api';
import type { ResourceSave } from '../../electron/platforms/bedrock/references/textures';
import { settings } from './settings';
import { errorMessage } from '../start/projects';
import { documentJson, patch } from '../../electron/platforms/bedrock/bedrock';
import { structurePath } from '../../electron/platforms/bedrock/native/structureView';
import { structureId } from '../../electron/platforms/bedrock/native/registry';
import {sides,splitBiome} from '../../electron/platforms/bedrock/native/biomeDocument';
import { findNodeAtLocation, parseTree } from 'jsonc-parser';
import { literal, snapshot, type JsonField, type JsonSnapshot } from './json';
import { PixelModel, type Clipboard } from './pixels/model';
import { PixelPreferences } from './pixels/palette';

export const displayPath = (path: string) => path.replace(/^ml-types:\//, '');
export const basename = (path: string) => path.split('/').at(-1)!;
export function language(path: string) {
  const languages: Record<string, string> = {
    json: 'json', jsonc: 'json', js: 'javascript', cjs: 'javascript', mjs: 'javascript',
    mcfunction: 'mcfunction', mcstructure:'json', molang: 'molang', lang: 'minecraft-lang',
    ts: 'typescript', md: 'markdown', png: 'png',
  };
  return languages[path.split('.').at(-1)!.toLowerCase()] ?? 'plaintext';
}

export interface Document {
  biome?:import('../../electron/platforms/bedrock/native/biomeDocument').BiomeAsset;
  path: string;
  headless?: boolean;
  sourceMode?: boolean;
  packSettings?: boolean;
  model?: editor.ITextModel;
  pixels?: PixelModel;
  view?: editor.ICodeEditorViewState | null;
  disk: DiskFile;
  revision: number;
  valid?: JsonSnapshot;
  readOnly?: boolean;
  dirty: boolean;
  external: boolean;
  saving: boolean;
  parsing?: boolean;
  parseTimer?: number;
}

type Decision = 'discard' | 'save' | 'cancel';
interface Host {
  paths:()=>Iterable<string>;
  refresh:()=>Promise<void>;
  address:(path:string)=>string;
  alias:(path:string)=>string;
  biome?:(path:string)=>Document['biome'];
  root: string;
  source: () => void;
  preview: (lines: PreviewLine[]) => Promise<boolean>;
  theme: Ref<Theme>;
  log: (message: Text) => void;
  notify: (message: Text) => void;
  showEditor: () => void;
  ask: (doc: Document, reason: 'close' | 'reload') => Promise<Decision>;
}

export function useDocuments(session: string, host: Host) {
  const files = shallowReactive<Document[]>([]);
  const selected = ref('');
  const current = computed(() => files.find(f => f.path === selected.value));
  const wrap = toRef(settings, 'wrap');
  const codeOptions = computed<editor.IEditorOptions>(() => ({
    fontSize: settings.codeSize, lineHeight: settings.codeSize + 8,
    minimap: { enabled: settings.minimap }, lineNumbers: settings.lineNumbers ? 'on' : 'off',
  }));
  const element = document.createElement('div');
  element.className = 'monaco-host';
  let code: typeof import('./code') | undefined;
  let editorView: editor.IStandaloneCodeEditor | undefined;
  const selection = ref<{ start: number; end: number; firstLine: number; lastLine: number }>();
  let semantic: ReturnType<typeof import('./code')['connectLanguage']> | undefined;
  // Only a versioned publication for this exact open model can certify a draft.
  let published = new WeakMap<Document, {
    version: number; errors: number; warnings: number; other: number; lines: number[];
    issues: { line: number; severity: number; message: string }[];
  }>();
  function diagnosticSummary(doc: Document, details = false) {
    const result = published.get(doc);
    if (result?.version !== doc.revision) return;
    const { errors, warnings, other, lines } = result;
    return { errors, warnings, other, lines, ...(details ? { issues: result.issues } : {}) };
  }
  const diagnostics = shallowReactive(new Map<string, editor.IMarkerData[]>());
  const problems = computed(() => [...diagnostics.entries()].sort(([a],[b]) =>
    Number(b === selected.value) - Number(a === selected.value) || a.localeCompare(b))
    .flatMap(([path, markers]) => markers.filter(m => m.severity >= 4).map(m => ({ ...m, path }))));
  let request = 0;
  let disposed = false;

  function serviceError(e: unknown) {
    if (!disposed) host.log(msg('documents.analysis', { reason: errorMessage(e) }));
  }
  function send(message: Message) {
    if (!disposed) void window.desktop.language(session, message).catch(serviceError);
  }
  // The language service indexes native paths. Publish both projections at
  // the same Monaco revision, with positions in the shared source document.
  function biomeLanguage(doc:Document,action:'open'|'change'|'close'){
    const link=doc.biome!;
    const messages=()=>{try{return splitBiome(doc.model!.getValue(),true).texts;}catch{return undefined;}};
    const drafts=action!=='close'?messages():undefined;
    for(const side of sides){
      const path=link[side];
      if(!path)continue;
      if(action==='close'){send({type:'close',path});continue;}
      const text=drafts?.[side]??doc.model!.getValue(),version=doc.revision;
      if(action==='open')send({type:'open',path,version,language:'json',text});
      else send({type:'change',path,version,changes:[{text}]});
    }
  }
  function didOpen(doc: Document) {
    if(doc.biome)return biomeLanguage(doc,'open');
    if (doc.model && !doc.readOnly && supported.test(doc.path)) send({ type: 'open', path: doc.path,
      version: doc.revision, language: doc.model.getLanguageId(), text: doc.model.getValue() });
  }
  const listen = window.desktop.onLanguage(event => {
    if (disposed || event.session !== session) return;
    if (event.type === 'diagnostics') {
      const doc = files.find(f => f.path === event.path||f.biome?.clientBiome===event.path);
      for (const d of event.diagnostics) {
        if (d.code==='UNKNOWN_COMMAND' && /\.mcfunction$/i.test(event.path))
          d.message=t('native.unknownCommand')+' / '+d.message;
        if (d.source!=='Bedrock')continue;
        if (typeof d.data?.iconKey === 'string') d.message = t('errors.iconDefinition',{key:d.data.iconKey});
        else if (d.data?.localized) d.message = display(d.data.localized);
      }
      if (event.version !== undefined && event.version !== doc?.revision) return;
      if (doc?.model && event.version === undefined && doc.dirty) return;
      if (doc && event.version !== undefined) {
        const errors = event.diagnostics.filter(d => d.severity === 1).length;
        const warnings = event.diagnostics.filter(d => d.severity === 2).length;
        published.set(doc, { version: event.version, errors, warnings, other: event.diagnostics.length - errors - warnings,
          issues: event.diagnostics.slice(0, 3).map(d => ({
            line: d.range.start.line + 1, severity: d.severity ?? 0, message: d.message,
          })),
          lines: event.diagnostics.slice(0, 12).map(d => d.range.start.line + 1) });
      }
      const markers = event.diagnostics.map(marker);
      if (markers.length) diagnostics.set(event.path, markers);
      else diagnostics.delete(event.path);
      if (doc?.model) code?.editor.setModelMarkers(doc.model, 'language', doc.biome?
        sides.flatMap(s=>diagnostics.get(doc.biome![s]??'')??[]):markers);
    } else if (event.type === 'warning') serviceError(event.detail);
    else if (event.type === 'restart' || event.type === 'failed') {
      published = new WeakMap();
      diagnostics.clear();
      for (const doc of files) if (doc.model) code?.editor.setModelMarkers(doc.model, 'language', []);
      if (event.type === 'failed') return host.notify(msg('documents.failed'));
      host.log(msg('documents.restart'));
      send({ type: 'start' });
      files.forEach(didOpen);
    }
  });
  send({ type: 'start' });
  // Docking can replace the panel's DOM. Reparent the editor and retain its
  // models, view states and undo stacks for the lifetime of the project.
  function mount(node: unknown) {
    if (node instanceof HTMLElement && element.parentElement !== node) {
      node.appendChild(element);
      nextTick(() => editorView?.layout());
    }
  }

  async function ensureEditor() {
    if (editorView) return;
    const module = await import('./code');
    if (disposed || editorView) return;
    code = module;
    editorView = code.createEditor(element, host.theme.value, wrap.value);
    editorView.onDidChangeCursorSelection(({ selection: range }) => {
      const model = editorView?.getModel();
      selection.value = model && model === current.value?.model && !range.isEmpty() ? {
        start: model.getOffsetAt(range.getStartPosition()), end: model.getOffsetAt(range.getEndPosition()),
        firstLine: range.startLineNumber, lastLine: range.endLineNumber,
      } : undefined;
    });
    editorView.updateOptions(codeOptions.value);
    semantic = module.connectLanguage({ session, root: host.root,address:host.address,alias:host.alias,paths:host.paths,
      document: path => files.find(f => f.path === path)?.model, navigate, apply, error: serviceError });
  }
  watch(host.theme, theme => code?.editor.setTheme('lattice-' + theme));
  watch(codeOptions, options => editorView?.updateOptions(options));
  watch(wrap, value => editorView?.updateOptions({ wordWrap: value ? 'on' : 'off' }));

  // The animation editor edits ITextModel directly. Attaching it to the
  // hidden code view would tokenize and lay out thousands of invisible lines.
  const deferCodeView = ref(false);
  function bindView(doc:Document|undefined) {
    const model=deferCodeView.value ? null : doc?.model ?? null;
    if (!editorView || editorView.getModel()===model) return;
    editorView.updateOptions({readOnly:!!doc?.readOnly});
    editorView.setModel(model);
    if (model && doc?.view) editorView.restoreViewState(doc.view);
  }
  watch(deferCodeView,hidden=>{
    const doc=current.value;
    if (hidden && doc?.model && editorView?.getModel()===doc.model) doc.view=editorView.saveViewState();
    bindView(doc);
    if (!hidden && doc?.model) editorView?.layout();
  },{flush:'post'});

  async function select(path: string) {
    request++;
    if (disposed || (path && !files.some(f => f.path === path))) return;
    const previous = current.value;
    if (previous?.model && editorView?.getModel()===previous.model) previous.view = editorView.saveViewState();
    selection.value = undefined;
    selected.value = path;
    host.showEditor();
    const next = current.value;
    bindView(next);
    semantic?.cleanup();
    if (deferCodeView.value) return;
    await nextTick();
    if (!next?.model || next !== current.value || disposed) return;
    editorView?.layout();
    if (element.offsetWidth) editorView?.focus();
  }

  function parse(doc: Document) {
    if (doc.model?.getLanguageId() !== 'json') return;
    try {
      const result = snapshot(doc.model.getValue(), doc.revision,doc.path);
      if (result) doc.valid = result;
    } catch { /* An excessively nested draft is still editable as text. */ }
    doc.parsing = false;
  }

  const clipboard = shallowReactive<Clipboard>({});
  const pixelPreferences=shallowReactive(new PixelPreferences(window.localStorage));
  async function readEditor(path:string):Promise<{disk:DiskFile;rgba?:Uint8Array}> {
    if (/\.png$/i.test(path)) return window.desktop.readPixels(session,host.address(path));
    return {disk:await window.desktop.readDocument(session,host.address(path))};
  }
  function attachPixels(doc:Document,rgba:Uint8Array) {
    const {width,height}=doc.disk.dimensions!;
    doc.pixels=shallowReactive(new PixelModel(width,height,rgba,clipboard,()=>{
      doc.revision++;
      doc.dirty=doc.pixels!.dirty;
    },()=>!!doc.readOnly||doc.saving||doc.external,pixelPreferences));
  }
  function add(path: string, disk: DiskFile,biome?:Document['biome'],rgba?:Uint8Array) {
    const doc = shallowReactive<Document>({
      path, disk, biome,revision: 1, dirty: false, external: false, saving: false, readOnly: path.startsWith('ml-types:'),
    });
    if (disk.kind === 'text') {
      const model = code!.createModel(semantic!.uri(path), disk.content, doc.readOnly ? 'typescript' : language(path));
      doc.model = model;
      doc.revision = model.getVersionId();
      // Monaco may normalize line endings. Compare drafts in model space, but
      // always compare the original bytes' fingerprint when writing to disk.
      doc.disk = { ...disk, content: model.getValue(undefined, true) };
      parse(doc);
      code!.editor.setModelMarkers(model, 'language', diagnostics.get(path) ?? []);
      didOpen(doc);
      model.onDidChangeContent(event => {
        doc.revision = model.getVersionId();
        if(doc.biome)biomeLanguage(doc,'change');
        else if (!doc.readOnly && supported.test(path)) {
          send({ type: 'change', path, version: doc.revision,
            changes: event.isFlush || event.isEolChange ? [{ text: model.getValue() }]
              : event.changes.map(c => ({ range: range(c.range), text: c.text })) });
        }
        doc.dirty = model.getValueLength(undefined, true) !== doc.disk.content.length
          || model.getValue(undefined, true) !== doc.disk.content;
        clearTimeout(doc.parseTimer);
        if (model.getLanguageId() === 'json') {
          doc.parsing = true;
          doc.parseTimer = window.setTimeout(() => parse(doc), 140);
        }
      });
    }
    if (rgba) attachPixels(doc,rgba);
    files.push(doc);
    return doc;
  }

  async function open(path: string) {
    path=host.alias(path);
    const asset=host.biome?.(path);
    if(asset)path=asset.primary;
    const existing = files.find(f => f.path === path);
    if (existing) {
      existing.headless = false;
      return select(path);
    }
    const ticket = ++request;
    try {
      const declaration = path.startsWith('ml-types:') && await semantic?.declaration(path);
      if (path.startsWith('ml-types:') && !declaration) throw failure('documents.noSource');
      const {disk,rgba} = declaration ? { disk:{ kind: 'text' as const, content: declaration, bytes: new TextEncoder().encode(declaration).length, hash: '' }, rgba:undefined } :
        await readEditor(asset?.source??path);
      if (ticket !== request) return;
      if (disk.kind === 'text') await ensureEditor();
      if (ticket !== request) return;
      const loaded=files.find(f=>f.path===path);
      if(loaded)loaded.headless=false;
      else add(path,disk,asset,rgba);
      await select(path);
      host.log(msg('workbench.opened', { path: displayPath(host.address(path)) }));
    } catch (error) {
      if (ticket === request) host.notify(errorMessage(error));
    }
  }

  // Related resource edits use a normal, undoable document without changing
  // the current tab. Reject a stale target before adding anything to its draft.
  async function relatedDocument(path:string, hash:string) {
    let doc = files.find(f=>f.path===path);
    if (!doc) {
      const disk = await window.desktop.readDocument(session,host.address(path));
      if (disk.kind !== 'text' || disk.hash !== hash) throw failure('documents.changed');
      await ensureEditor();
      if (disposed) throw failure('documents.changed');
      doc = files.find(f=>f.path===path) ?? add(path,disk);
    }
    if (disposed || doc.external || doc.readOnly || !doc.model || doc.disk.hash !== hash) throw failure('documents.changed');
    return doc;
  }
  async function editRelated(path:string, hash:string, edit:(text:string)=>string) {
    const doc = await relatedDocument(path,hash);
    const source = doc.model!.getValue();
    replaceJson(doc,source,edit(source));
  }

  // Load or reuse a real undoable document inside docs.files without switching
  // the active tab. Keeps project-wide Ctrl+S save, close guard and conflict tracking.
  async function ensureDocument(path: string, headless = false) {
    const asset = host.biome?.(path);
    const key = asset?.primary ?? path;
    let doc = files.find(f => f.path === key);
    if (!doc) {
      const disk = await window.desktop.readDocument(session, host.address(asset?.source ?? path));
      if (disk.kind !== 'text') throw failure('documents.noSource');
      await ensureEditor();
      if (disposed) throw failure('documents.changed');
      // A foreground open can win the same read. Never hide its tab.
      doc = files.find(f => f.path === key);
      if (!doc) {
        doc = add(key, disk, asset);
        if (headless) doc.headless = true;
      }
    }
    if (disposed || !doc.model) throw failure('documents.noSource');
    return doc;
  }

  function undoDocument(doc: Document | undefined, direction: 'undo' | 'redo' = 'undo') {
    if (!doc?.model || doc.readOnly || doc.external || doc.saving || disposed || !files.includes(doc)) return false;
    if (doc === current.value && !deferCodeView.value) {
      run(direction);
      return true;
    }
    // A resource inspected next to a different source tab owns its own
    // Monaco history. Swapping the visible model changes focus and routes
    // asynchronous editor actions to the wrong document.
    const model = doc.model;
    if (!(direction==='undo'?model.canUndo():model.canRedo())) return false;
    const finish = () => {
      if (disposed || !files.includes(doc) || doc.model!==model) return;
      clearTimeout(doc.parseTimer);
      parse(doc);
    };
    const result = model[direction]();
    if (result) void result.then(finish,error=>{if(!disposed)host.notify(errorMessage(error));});
    else finish();
    return true;
  }

  // Start all writes in the same renderer turn. The workspace serializes the
  // IPC calls. A close request and a project save can share the same receipt.
  type Receipt = { issue?: Text; hash?: string };
  const writing = new Map<Document, Promise<Receipt>>();
  function persist(doc: Document, scope: boolean | ResourceSave = false): Promise<Receipt> {
    const pending = writing.get(doc);
    if (pending) return pending;
    if ((!doc.model && !doc.pixels) || doc.readOnly || !files.includes(doc)) return Promise.resolve({ issue: msg('documents.noSource') });
    if (!doc.dirty) return Promise.resolve({});
    if (doc.pixels?.busy) return Promise.resolve({ issue: msg('workbench.busy') });
    doc.model?.pushStackElement();
    doc.saving = true;
    const operation = doc.pixels ? writePixels(doc,doc.pixels) : write(doc,doc.model!.getValue(undefined,true),doc.revision,scope);
    const result = operation.finally(() => {
      writing.delete(doc);
      doc.saving = false;
    });
    writing.set(doc, result);
    return result;
  }
  async function writePixels(doc:Document,pixels:PixelModel):Promise<Receipt> {
    try {
      const version=pixels.version;
      const data=pixels.composite();
      const disk=await window.desktop.savePixels(session,host.address(doc.path),doc.disk.hash,
        new Uint8Array(data.buffer,data.byteOffset,data.byteLength));
      if (!disk) {
        doc.external=true;
        return {issue:msg('documents.changed')};
      }
      doc.disk=disk;
      pixels.saved=version;
      doc.dirty=pixels.dirty;
      doc.external=false;
      host.log(msg('documents.version',{path:doc.path,hash:disk.hash}));
      return {hash:disk.hash};
    } catch (error) { return {issue:errorMessage(error)}; }
  }
  // Capture every Monaco snapshot before starting the IPC, sharing receipts
  // with single-file saves and close guards, just like persist().
  function persistScripts(drafts:Document[]){
    if(drafts.some(d=>writing.has(d)||!d.model||d.external||d.readOnly||!files.includes(d)))return false;
    const rows=drafts.map(doc=>({path:host.address(doc.path),hash:doc.disk.hash,content:doc.model!.getValue(undefined,true)}));
    const batch=window.desktop.saveScripts(session,rows);
    drafts.forEach((doc,i)=>{
      doc.model!.pushStackElement();
      doc.saving=true;
      const receipt=batch.then(results=>{
        const {hash,bytes}=results[i], content=rows[i].content;
        doc.disk={...doc.disk,hash,bytes,content};
        doc.dirty=doc.model!.getValue(undefined,true)!==content;
        doc.external=false;
        host.log(msg('documents.version',{path:doc.path,hash}));
        return {hash};
      }).catch(error=>({issue:errorMessage(error)})).finally(()=>{
        writing.delete(doc); doc.saving=false;
      });
      writing.set(doc,receipt);
    });
    return true;
  }
  async function write(doc: Document, content: string, revision: number, scope: boolean | ResourceSave): Promise<Receipt> {
    try {
      const result = await window.desktop.saveDocument(session,host.address(doc.biome?.source??doc.path),content,doc.disk.hash,scope);
      if (result.status === 'changed') {
        doc.external = true;
        return { issue: msg('documents.changed') };
      }
      const saved = result.content ?? content;
      doc.disk = { ...doc.disk, content: saved, hash: result.hash, bytes: result.bytes };
      // Apply native defaults only if the user hasn't typed during the save.
      if (saved !== content && doc.revision === revision)
        replaceJson(doc, doc.model!.getValue(), saved.replace(/^\uFEFF/, ''));
      doc.dirty = doc.model!.getValue(undefined, true) !== saved;
      doc.external = false;
      host.log(msg('documents.version', { path: host.address(doc.path), hash: result.hash }));
      return { hash: result.hash };
    } catch (error) {
      return { issue: errorMessage(error) };
    }
  }

  const saveIssues=shallowReactive(new Map<Document,Text>());
  watch(()=>files.map(d=>[d,d.dirty,d.external]),()=>{
    for(const d of saveIssues.keys())if(!files.includes(d)||!d.dirty&&!d.external)saveIssues.delete(d);
  });
  async function save(doc = current.value) {
    if (!doc) return false;
    const { issue } = await persist(doc);
    if(issue||doc.dirty)saveIssues.set(doc,msg('errors.file',{path:doc.path,reason:issue??msg('documents.newer')}));
    else saveIssues.delete(doc);
    if (typeof issue === 'object' && issue.key === 'errors.access') host.notify(msg('close.access', { path: doc.path }));
    else if (issue) host.notify(msg('errors.file', { path: doc.path, reason: issue }));
    else if (doc.dirty) host.notify(msg('errors.file', { path: doc.path, reason: msg('documents.newer') }));
    return !issue && !doc.dirty;
  }

  async function reload(doc = current.value) {
    if (!doc || doc.saving || doc.readOnly) return;
    if (doc.dirty && await host.ask(doc, 'reload') !== 'discard') return;
    const revision = doc.revision;
    const baseline = doc.disk;
    const {disk,rgba} = await readEditor(doc.biome?.source??doc.path);
    if (!files.includes(doc) || doc.saving || revision !== doc.revision || baseline !== doc.disk) return;
    doc.disk = disk;
    if (rgba) { attachPixels(doc,rgba); doc.revision++; }
    if (doc.model) {
      doc.model.setValue(disk.content);
      doc.disk = { ...disk, content: doc.model.getValue(undefined, true) };
      doc.valid = undefined;
      parse(doc);
    }
    doc.external = doc.dirty = false;
    host.log(msg('workbench.reloaded', { path: doc.path }));
  }

  async function checkDisk(paths?: string[], removed?: ReadonlySet<string>, paused?:()=>boolean) {
    const changed = paths?.map(p => p.toLowerCase());
    const unchanged = new Set<string>();
    for (const doc of files) {
      if (disposed || paused?.()) return;
      const path = doc.path.toLowerCase();
      if (doc.readOnly || doc.saving || (changed?.length && !changed.some(p => path === p || path.startsWith(p + '/') || doc.biome?.clientBiome?.toLowerCase()===p || doc.biome?.source.toLowerCase()===p))) continue;
      const base = doc.disk;
      if (removed?.has(doc.biome?.source ?? doc.path)) {
        doc.external = true;
        continue;
      }
      const disk = await window.desktop.readDocument(session,host.address(doc.biome?.source??doc.path)).catch(() => null);
      if (paused?.()) return;
      if (disposed || doc.disk !== base || doc.saving || !files.includes(doc)) continue;
      // A texture rename can leave the native alias and its byte hash unchanged.
      doc.external = disk?.hash !== base.hash || !!disk&&disk.kind==='text'&&
        disk.content.replace(/\r\n/g,'\n')!==base.content.replace(/\r\n/g,'\n');
      if (!doc.external) unchanged.add(doc.path);
      if (doc.external && !doc.dirty && doc.model && disk?.kind === 'text' && supported.test(doc.path)) {
        doc.model.setValue(disk.content);
        doc.disk = { ...disk, content: doc.model.getValue(undefined, true) };
        doc.dirty = doc.external = false;
        doc.valid = undefined;
        parse(doc);
      }
    }
    return unchanged;
  }

  // Stop waiting for a slow write without cancelling it or resuming a late close.
  async function waitForWrite<T>(operation: Promise<T>, path: string) {
    let timer: number | undefined;
    try {
      return await Promise.race([operation, new Promise<undefined>(resolve => {
        timer = window.setTimeout(() => {
          host.notify(msg('errors.file', { path, reason: msg('documents.saving') }));
          resolve(undefined);
        }, 5000);
      })]);
    } finally { window.clearTimeout(timer); }
  }
  async function allowClose(doc: Document) {
    if (doc.saving) {
      host.notify(msg('errors.file', { path: doc.path, reason: msg('documents.saving') }));
      return false;
    }
    if (!doc.dirty) return true;
    const revision = doc.revision;
    const response = await host.ask(doc, 'close');
    if (response === 'cancel') return false;
    if (doc.revision !== revision || doc.saving) {
      host.notify(msg('errors.file', { path: doc.path, reason: msg('documents.newer') }));
      return false;
    }
    return response === 'discard' || !!await waitForWrite(save(doc), doc.path);
  }

  function remove(doc: Document) {
    if (!files.includes(doc)) return;
    clearTimeout(doc.parseTimer);
    if(doc.biome)biomeLanguage(doc,'close');
    else if (doc.model && !doc.readOnly && supported.test(doc.path)) send({ type: 'close', path: doc.path });
    doc.model?.dispose();
    files.splice(files.indexOf(doc), 1);
  }
  // Inline inspectors own real documents, but only visible tabs can take focus.
  function nearbyTab(doc: Document, removed?: ReadonlySet<string>) {
    const index = files.indexOf(doc);
    const visible = (f: Document) => !f.headless && !removed?.has(f.path);
    const next = files.slice(index + 1).find(visible) ?? files.slice(0, index).reverse().find(visible);
    return next?.path ?? '';
  }
  // Commit has already succeeded. Switch once, directly to a surviving tab,
  // and invalidate pending open requests before disposing the removed models.
  async function closeDeleted(paths: Set<string>) {
    request++;
    const gone = files.filter(doc => paths.has(doc.path) && !doc.dirty && !doc.saving);
    if (current.value && gone.includes(current.value)) {
      await select(nearbyTab(current.value, paths));
    }
    for (const doc of gone) remove(doc);
    for (const path of paths) diagnostics.delete(path);
    send({ type: 'refresh' });
  }
  function commitInspector() {
    const input = document.activeElement;
    if ((input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) &&
        input.closest('.workbench') && !input.closest('.monaco-editor')) input.blur();
  }
  async function close(doc = current.value) {
    if (doc === current.value) commitInspector();
    if (!doc || !await allowClose(doc) || !files.includes(doc)) return false;
    if (current.value === doc) await select(nearbyTab(doc));
    remove(doc);
    return true;
  }
  async function canLeave() {
    commitInspector();
    const reviewed = new Map<Document, number>();
    for (const doc of files) {
      if (!await allowClose(doc)) return false;
      reviewed.set(doc, doc.revision);
    }
    const changed = files.find(doc => doc.saving || (doc.dirty && reviewed.get(doc) !== doc.revision));
    if (changed) { host.notify(msg('errors.file', { path: changed.path, reason: msg('documents.newer') })); return false; }
    return true;
  }

  async function saveAs(path: string, source: Document) {
    if (files.some(f => f.path.toLowerCase() === host.alias(path).toLowerCase())) throw failure('documents.open');
    if (!source.model || source.readOnly) throw failure('documents.noSource');
    const content = source.model.getValue(undefined, true);
    if (structurePath(source.path)) {
      const stem=path.match(/(?:^|\/)structures\/(.+)\.mcstructure$/)?.[1];
      if (!stem) throw failure('native.path');
      await window.desktop.createContent(session,{kind:'structure',name:'',language:'js',id:structureId(stem),
        structureFrom:{path:host.address(source.path),hash:source.disk.hash,projection:content,destination:path}});
    } else {
      const result = await window.desktop.saveDocument(session, path, content, null);
      if (result.status === 'changed') throw failure('documents.exists');
    }
    host.log(msg('workbench.savedAs', { path }));
    if(path.startsWith('/')){
      await host.refresh();
      path=host.alias(path);
    }
    await open(path);
    if (current.value?.path !== path) return;
    if (source.model.getValue(undefined, true) === content) remove(source);
  }

  function editField(field: JsonField, value: string | boolean) {
    const doc = current.value;
    if (!doc?.model || doc.valid?.revision !== doc.revision || !doc.valid.fields.includes(field)) return;
    const text = literal(field, value);
    if (text === undefined) return host.notify(msg('documents.number'));
    const start = doc.model.getPositionAt(field.offset);
    const end = doc.model.getPositionAt(field.offset + field.length);
    const range = { startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: end.lineNumber, endColumn: end.column };
    editorView?.pushUndoStop();
    editorView?.executeEdits('inspector', [{ range, text }]);
    editorView?.pushUndoStop();
    clearTimeout(doc.parseTimer);
    parse(doc);
    editorView?.revealRangeInCenterIfOutsideViewport(range);
  }

  // Rename just the quoted token. This retains sibling order, numeric literals,
  // formatting and extension fields exactly, with one entry in the source history.
  function renameJsonKey(keys: string[], next: string) {
    const doc = current.value;
    if (!doc?.model || doc.external || doc.readOnly || !keys.length) return;
    const source = doc.model.getValue();
    const tree = parseTree(source);
    const key = tree && findNodeAtLocation(tree, keys)?.parent?.children?.[0];
    if (key?.type !== 'string' || key.value !== keys.at(-1) || key.value === next) return;
    const result = source.slice(0,key.offset) + JSON.stringify(next) + source.slice(key.offset+key.length);
    try { documentJson(doc.path,result); } catch (reason) { host.notify(errorMessage(reason)); return; }
    replaceJson(doc,source,result);
  }

  function editJson(keys: (string | number)[], value: unknown, doc = current.value) { editMany([{ keys, value }], doc); }

  type FieldChange={keys:(string|number)[];value:unknown};
  // Typed component controls can explicitly repair a scalar (e.g. false → 0).
  // The ordinary document patcher still rejects changes of representation.
  function editComponents(changes:FieldChange[],doc=current.value) {
    editMany(changes,doc,(text,keys,value,path)=>put(keys,value)(text,path));
  }
  function editMany(changes:FieldChange[],doc=current.value,write:typeof patch=patch) {
    if (!doc?.model || doc.external || doc.readOnly || doc.saving) return;
    const original = doc.model.getValue();
    let result: string;
    try { result = changes.reduce((text, change) => write(text, change.keys, change.value, doc.path), original); }
    catch (error) { host.notify(errorMessage(error)); return; }
    replaceJson(doc, original, result);
  }

  function replaceJson(doc: Document, original: string, result: string) {
    if (!doc.model || result === original) return;
    // Limit Monaco's undo and selection changes to the affected range.
    let start = 0, end = 0;
    while (original[start] === result[start] && start < original.length) start++;
    while (end < Math.min(original.length, result.length) - start && original.at(-1 - end) === result.at(-1 - end)) end++;
    if (original[start - 1] === '\r') start--;
    if (end && original.at(-end) === '\n') end--;
    const a = doc.model.getPositionAt(start);
    const b = doc.model.getPositionAt(original.length - end);
    const range = { startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column };
    doc.model.pushStackElement();
    doc.model.pushEditOperations([], [{ range, text: result.slice(start, result.length - end) }], () => null);
    doc.model.pushStackElement();
    clearTimeout(doc.parseTimer);
    parse(doc);
  }

  function run(id: string) {
    const actions: Record<string, string> = {
      undo: 'undo', redo: 'redo', find: 'actions.find', replace: 'editor.action.startFindReplaceAction',
      cut: 'editor.action.clipboardCutAction', copy: 'editor.action.clipboardCopyAction',
      paste: 'editor.action.clipboardPasteAction', selectAll: 'editor.action.selectAll',
      format: 'editor.action.formatDocument', palette: 'editor.action.quickCommand',
    };
    if (!current.value?.model || !actions[id]) return;
    host.showEditor();
    nextTick(() => {
      editorView?.focus();
      editorView?.trigger('menu', actions[id], null);
    });
  }
  async function navigateReference(point: import('../../electron/platforms/bedrock/references/graph').Point) {
    await open(point.path);
    const doc = current.value;
    if (disposed || !doc?.model || doc.path!==point.path&&doc.biome?.clientBiome!==point.path) return;
    const model = doc.model;
    const tree = point.field.length ? parseTree(model.getValue()) : undefined;
    const keys=doc.biome?point.field.length===3&&point.field.at(-1)==='identifier'?['identifier']:
      [doc.biome.clientBiome===point.path?'clientBiome':'biome',...point.field]:point.field;
    const value = tree && findNodeAtLocation(tree,keys);
    const node = point.key ? value?.parent?.children?.[0] : value;
    const span = node ? [node.offset,node.offset+node.length] : point.span;
    if (!span) return navigate(point.path);
    const a = model.getPositionAt(span[0]), b = model.getPositionAt(span[1]);
    await navigate(point.path,{startLineNumber:a.lineNumber,startColumn:a.column,endLineNumber:b.lineNumber,endColumn:b.column});
  }
  async function navigate(path: string, at?: IRange) {
    path=host.alias(path);
    await open(path);
    if (disposed || current.value?.path !== path&&current.value?.biome?.clientBiome!==path) return;
    host.source();
    await nextTick();
    editorView?.focus();
    if (at) {
      editorView?.setSelection(at);
      editorView?.revealRangeInCenter(at);
    }
  }
  async function apply(origin: string, plan: Plan, forRename = false) {
    try {
      const rows: PreviewLine[] = [];
      const seen = new Set<string>();
      const stage = await Promise.all(plan.documentChanges.map(async change => {
        const path = semantic?.relative(code!.Uri.parse(change.textDocument.uri));
        if (!path || path.startsWith('ml-types:') || seen.has(path.toLowerCase())) throw failure('documents.rejected');
        seen.add(path.toLowerCase());
        const doc = files.find(f => f.path === path);
        const version = change.textDocument.version;
        if ((doc?.revision ?? null) !== version || doc?.external || doc?.saving || (doc?.dirty && path !== origin))
          throw failure('documents.rejected');
        const disk = await window.desktop.readDocument(session,host.address(path));
        if (disk.hash !== change.hash || (doc && disk.hash !== doc.disk.hash) || disk.kind !== 'text') throw failure('documents.rejected');
        const source = doc?.model?.getValue() ?? disk.content.replace(/^\uFEFF/,'');
        const lines = source.split(/\r?\n/);
        const edits = change.edits.map(edit).sort((a,b) => a.range.startLineNumber - b.range.startLineNumber
          || a.range.startColumn - b.range.startColumn);
        for (const [i, op] of edits.entries()) {
          const r = op.range, prev = edits[i-1]?.range;
          const a = lines[r.startLineNumber-1], b = lines[r.endLineNumber-1];
          if (a === undefined || b === undefined || r.startColumn < 1 || r.endColumn < 1 ||
            r.startColumn > a.length + 1 || r.endColumn > b.length + 1 || r.endLineNumber < r.startLineNumber ||
            (r.startLineNumber === r.endLineNumber && r.endColumn < r.startColumn) ||
            (prev && (prev.endLineNumber > r.startLineNumber ||
              (prev.endLineNumber === r.startLineNumber && prev.endColumn > r.startColumn)))) throw failure('documents.rejected');
          rows.push({ file: path, line: r.startLineNumber, before: lines.slice(r.startLineNumber-1,r.endLineNumber).join('\n'),
            after: a.slice(0,r.startColumn-1) + op.text + b.slice(r.endColumn-1) });
        }
        return { path, doc, disk, version, edits, rows: rows.filter(r => r.file === path) };
      }));
      if (!rows.length || disposed || !await host.preview(stage.flatMap(s => s.rows))) return;
      const latest = await Promise.all(stage.map(s => window.desktop.readDocument(session,host.address(s.path))));
      if (disposed || stage.some(({ path, doc, disk, version }, i) => latest[i].hash !== disk.hash ||
        files.find(f => f.path === path) !== doc || doc?.saving || doc?.external || (doc?.revision ?? null) !== version))
        throw failure('documents.rejected');
      const models = stage.map(s => (s.doc ?? add(s.path,s.disk)).model!);
      if (forRename) {
        editorView?.focus();
        // Return only approved, versioned text edits to Monaco's bulk edit service.
        // It checks all model versions before applying and announces the real counts.
        return { edits: models.flatMap((model, i) => stage[i].edits.map(textEdit => ({
          resource: model.uri, versionId: model.getVersionId(), textEdit,
        }))) };
      }
      for (const [i, model] of models.entries()) {
        model.pushStackElement();
        model.pushEditOperations([], stage[i].edits, () => null);
        model.pushStackElement();
      }
      editorView?.focus();
    } catch (error) { if (!disposed) host.notify(errorMessage(error)); }
  }

  async function apiSymbol(){
    const model=editorView?.getModel(),at=editorView?.getPosition();
    if(!model||!at||model!==current.value?.model)return '';
    const selected=selection.value;
    if(selected&&selected.end-selected.start<=120){
      const text=model.getValue().slice(selected.start,selected.end).trim();
      if(/^[\w.:]+$/.test(text))return text;
    }
    const word=model.getWordAtPosition(at)?.word;
    if(!word)return '';
    return await semantic?.apiSymbol(model,at).catch(()=>undefined)??word;
  }
  onBeforeUnmount(() => {
    disposed = true;
    request++;
    listen();
    semantic?.dispose();
    diagnostics.clear();
    editorView?.dispose();
    for (const doc of [...files]) remove(doc);
  });
  return { files, selected, current, selection, apiSymbol, wrap, mount, open, select, save, saveIssues, persist, persistScripts, commitInspector, reload, checkDisk, navigateReference,
    close, closeDeleted, canLeave, waitForWrite, saveAs, editField, editJson, editMany, editComponents, editRelated, relatedDocument, ensureDocument, undoDocument, renameJsonKey, replaceJson, diagnosticSummary, run, problems, navigate, deferCodeView, reindex: () => send({ type: 'refresh' }), focus: () => editorView?.focus() };
}
