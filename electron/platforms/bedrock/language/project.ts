import {scriptPreview} from '../workspace/declarations';
import {contentVersion} from '../compatibility/target';
import path from 'node:path';
import previewKnowledge from './mct/knowledge/data/bedrock-knowledge.preview.json';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { projectInfo } from '../project';
import { checkStructureEdits } from '../native/structure';
import { structurePath } from '../native/structureView';
import { documentJson } from '../bedrock';
import { display, diagnostic } from '../../../i18n';
import { inspectNative } from '../compatibility/inspect';
import { metadataFolder, missing, nativePart, projectFile, resources } from '../../../files';
import { readDisk } from '../editor/disk';
import { WorkspaceIndex, normalizePath } from './mct/lsp/WorkspaceIndex';
import { registerBedrockKnowledge, setActiveBedrockChannel } from './mct/knowledge/BedrockKnowledge';
import type { IBedrockKnowledge } from './mct/knowledge/IBedrockKnowledge';
import { dependencies, type Config } from './versions';
import { Bedrock } from './bedrock';
import { Scripts, type FileEdits } from './scripts';
import { scriptPattern, supported } from './patterns';
import type { Plan, Diagnostic } from '../../../language/protocol';

export const toUri = (file: string) => pathToFileURL(file).href;
export const toFile = (uri: string) => normalizePath(fileURLToPath(uri));
const manifest = /\/manifest\.json$/i;
const image = /\.(png|jpg|jpeg|tga)$/i;
const idOf = (file: string) => /\.(jsonc?|mcstructure)$/i.test(file) ? 'json' :
  /\.lang$/i.test(file) ? 'minecraft-lang' : file.split('.').at(-1)!.toLowerCase();

interface Disk { hash: string; doc: TextDocument }
type Publisher = (uri: string, diagnostics: Diagnostic[], version?: number) => void;

export class LanguageProject {
  private disk = new Map<string, Disk>();
  readonly docs = new Map<string, TextDocument>();
  private open = new Map<string, number>();
  private assets = new Set<string>();
  private draftIcons = new Map<string,string>();
  setDraftIcons(icons: Record<string,string>) {
    this.draftIcons = new Map(Object.entries(icons).map(([key,file]) => [key, this.root + '/' + file]));
    this.schedule();
  }
  private programs = new Map<string, Scripts>();
  private scopes=new Map<string,string>();
  setScopes(rows:[string,string][]){
    this.scopes=new Map(rows.map(([path,scope])=>[this.root+'/'+path,scope]));
    this.resetPrograms();
    if(this.bedrock)this.schedule(undefined,true);
  }
  private index = new WorkspaceIndex({
    listFiles: async () => [...this.docs.keys()],
    readFile: async file => this.docs.get(file)?.getText(),
    exists: async file => this.docs.has(file),
  });
  bedrock!: Bedrock;
  private generation = 0;
  private revision = 0;
  private timer?: NodeJS.Timeout;
  private fullValidationPending = true;
  private diagnosed = new Map<string, string>();
  constructor(readonly root: string, private config: Config, private publish: Publisher,
    private warning: (s: string) => void, private readonly view = root,private readonly generatedPacks=false) {}
  get count() { return this.docs.size; }
  getVersion(file: string) { return this.open.get(file); }
  private identify(input: string) {
    if (!path.isAbsolute(input)) return;
    const relative = normalizePath(path.relative(this.root, input));
    if (!relative.split('/').every(nativePart)) return;
    return { relative, file: this.root + '/' + relative };
  }
  private async read(relative: string, file: string) {
    try {
      const disk = await readDisk(await projectFile(this.view, relative));
      const old = this.disk.get(file);
      if (old?.hash === disk.hash) return old;
      return { hash: disk.hash, doc: TextDocument.create(toUri(file), idOf(file), ++this.revision, disk.content.replace(/^\uFEFF/, '')) };
    } catch (error) {
      if (!missing(error)) this.warning('Cannot index ' + relative);
    }
  }
  async scan(target = this.config.target) {
    const info = await projectInfo(this.view);
    this.config = { target: info.metadataHash ? info.version : target, platform:info.platform, experiments:info.experiments };
    try {
      const dir = await metadataFolder(this.view);
      const raw = JSON.parse((await readDisk(path.join(dir, 'language.json'))).content);
      this.config.preview = raw.channel === 'preview';
    } catch (e) {
      if (!missing(e)) this.warning('Cannot read lattice/language.json');
    }
    if (this.config.preview) registerBedrockKnowledge(previewKnowledge as unknown as IBedrockKnowledge);
    setActiveBedrockChannel(this.config.preview ? 'preview' : 'retail');
    const entries = await resources(this.view);
    const next = new Map<string, Disk>();
    this.assets.clear();
    const paths: string[] = [];
    for (const entry of entries) {
      if (entry.folder) continue;
      if (image.test(entry.path)) this.assets.add(this.root + '/' + entry.path);
      if (supported.test(entry.path)) paths.push(entry.path);
    }
    let bytes = 0;
    let cursor = 0;
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (cursor < paths.length && bytes < 128 * 1024 * 1024) {
        const relative = paths[cursor++];
        const file = this.root + '/' + relative;
        const disk = await this.read(relative, file);
        if (disk) {
          next.set(file, disk);
          bytes += disk.doc.getText().length * 2;
        }
      }
    }));
    if (cursor < paths.length) this.warning('Language index limited to 128 MiB of text.');
    for (const file of this.disk.keys()) if (!next.has(file)) this.remove(file);
    this.disk = next;
    for (const relative of paths) {
      const file = this.root + '/' + relative;
      const disk = next.get(file);
      if (disk && !this.open.has(file)) this.docs.set(file, disk.doc);
    }
    await this.rebuild();
  }
  private async rebuild() {
    const minEngineVersion=contentVersion(this.config.target);
    const packs=this.generatedPacks?[
      {root:this.root+'/BP',type:'behavior' as const,minEngineVersion,hasScripts:true},
      {root:this.root+'/RP',type:'resource' as const,minEngineVersion}
    ]:undefined;
    await this.index.build([this.root],{packs});
    this.bedrock = new Bedrock(this.index, this.assets, this.config);
    this.bedrock.mct.documentTextProvider = file => this.docs.get(file)?.getText();
    this.bedrock.mct.isPathWithin = async (_, file) => this.docs.has(file);
    this.bedrock.mct.langLineReader = loc => this.docs.get(loc.path)?.getText().split(/\r?\n/)[loc.line];
    for (const [file, doc] of this.docs) this.bedrock.links.update(file, doc);
    this.resetPrograms();
    this.schedule();
  }
  declaration(uriPath: string) {
    for (const program of this.programs.values()) {
      const source = program.declaration(uriPath.replace(/^\/@minecraft\//, '/__bedrock__/'));
      if (source) return source;
    }
    return null;
  }
  private resetPrograms() {
    for (const program of this.programs.values()) program.dispose();
    this.programs.clear();
  }
  private pack(file: string) { return this.index.getPackForFile(file)?.root ?? this.root; }
  scripts(file: string) {
    if (!scriptPattern.test(file)) return;
    const root = this.pack(file);
    let program = this.programs.get(root);
    if (!program) {
      const files = new Map([...this.docs].filter(([f]) => scriptPattern.test(f) && this.pack(f) === root));
      const declarations=this.generatedPacks?scriptPreview({name:'editor',version:this.config.target},
        new Map([...files].map(([name,doc])=>[name.slice(root.length+1),doc.getText()]))):
        this.docs.get(root+'/manifest.json')?.getText()??'{}';
      const types = dependencies(declarations, this.config,
        files.has(root+'/scripts/main.ts') || files.has(root+'/scripts/main.js'));
      program = new Scripts(root, types, files,this.scopes);
      this.programs.set(root, program);
    }
    return program;
  }
  private remove(file: string) {
    this.docs.delete(file);
    this.diagnosed.delete(file);
    this.publish(toUri(file), []);
  }
  async watched(paths: string[]) {
    if (!paths.length || paths.some(f => !supported.test(f) && !image.test(f))) return this.scan();
    const updated: string[] = [];
    let rebuild = false;
    for (const input of paths) {
      const location = this.identify(input);
      if (!location) continue;
      const { file, relative } = location;
      if (image.test(file)) { rebuild = true; continue; }
      const disk = await this.read(relative, file);
      const old = this.disk.get(file);
      if (disk === old) continue;
      if (disk) this.disk.set(file, disk);
      else this.disk.delete(file);
      if (this.open.has(file) && disk && this.docs.has(file)) continue;
      if (disk) this.docs.set(file, disk.doc);
      else this.remove(file);
      if (manifest.test(file) || !old || !disk) rebuild = true;
      else updated.push(file);
    }
    if (paths.some(f => image.test(f))) return this.scan();
    if (rebuild) return this.rebuild();
    if (updated.length) {
      const symbolsChanged = await this.index.updateFiles(updated);
      for (const file of updated) this.update(file, this.docs.get(file)!);
      this.schedule(undefined, !symbolsChanged && updated.every(f => scriptPattern.test(f)));
    }
  }
  private update(file: string, doc: TextDocument) {
    this.bedrock.links.update(file, doc);
    if (scriptPattern.test(file)) this.programs.get(this.pack(file))?.update(file, doc);
  }
  async sync(input: string, version?: number, text?: string, changes?: Parameters<typeof TextDocument.update>[1]) {
    const location = this.identify(input);
    if (!location || !supported.test(location.file)) return;
    const { file } = location;
    const previous = this.docs.get(file);
    if (version === undefined) {
      this.open.delete(file);
      const saved = this.disk.get(file);
      if (saved) this.docs.set(file, saved.doc);
      else this.remove(file);
    } else {
      if (changes && (!previous || !this.open.has(file) || version <= this.open.get(file)!)) return;
      const next = TextDocument.create(toUri(file), idOf(file), ++this.revision, text ?? previous?.getText() ?? '');
      if (changes) TextDocument.update(next, changes, this.revision);
      this.open.set(file, version);
      this.docs.set(file, next);
    }
    const doc = this.docs.get(file);
    if (!doc || !previous || manifest.test(file)) return this.rebuild();
    const symbolsChanged = await this.index.updateFile(file, doc.getText());
    this.update(file, doc);
    this.schedule(file, !symbolsChanged && scriptPattern.test(file));
  }
  plan(changes: FileEdits[]): Plan | null {
    if (!changes.length || changes.some(c => !this.docs.has(c.path) || !c.edits.length || !this.disk.has(c.path))) return null;
    return { documentChanges: changes.map(c => ({
      textDocument: { uri: toUri(c.path), version: this.open.get(c.path) ?? null },
      hash: this.disk.get(c.path)!.hash, edits: c.edits,
    })) };
  }
  private schedule(first?: string, onlyScripts = false) {
    // Script edits can also change command symbols. Complete any interrupted full pass
    // before limiting later checks to the compiler and its importers.
    if (!onlyScripts) this.fullValidationPending = true;
    const current = ++this.generation;
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      const queue = new Set([...(first ? [first] : []), ...this.open.keys(), ...this.docs.keys()]);
      let start = performance.now();
      for (const file of queue) {
        if (current !== this.generation) return;
        const doc = this.docs.get(file);
        if (!doc || file.endsWith('.d.ts') || (!this.fullValidationPending && !scriptPattern.test(file))) continue;
        try {
          const errors = structurePath(file) ? this.structureIssues(file,doc) :
            this.scripts(file)?.diagnostics(file) ?? await this.bedrock.diagnostics(file, doc, this.open.has(file) ? this.draftIcons : undefined);
          if (current !== this.generation) return;
          const version = this.open.get(file);
          const key = JSON.stringify([version, errors]);
          if (this.diagnosed.get(file) !== key && (errors.length || this.diagnosed.has(file) || version !== undefined)) {
            this.diagnosed.set(file, key);
            this.publish(doc.uri, errors, version);
          }
        } catch (e) { this.warning(file + ' · ' + String(e)); }
        if (performance.now() - start > 12) {
          await new Promise<void>(done => setImmediate(done));
          start = performance.now();
        }
      }
      if (current === this.generation) this.fullValidationPending = false;
    }, 220);
  }
  private structureIssues(file:string,doc:TextDocument):Diagnostic[] {
    const source='Bedrock NBT', range={start:doc.positionAt(0),end:doc.positionAt(1)};
    try {
      const text=doc.getText(),saved=this.disk.get(file)?.doc.getText();
      const view=documentJson(file,text);
      if (saved && saved!==text) checkStructureEdits(documentJson(file,saved),view);
      const {target:version,platform,experiments}=this.config;
      return inspectNative('structure',view,{version,platform,experiments}).map(i=>
        ({source,range,code:i.code,severity:i.level==='error'?1:2,message:display(i.message,'en-US')}));
    } catch (error) {
      return [{source,range,severity:1,code:'structure',message:display(diagnostic(error),'en-US')}];
    }
  }
  dispose() {
    this.generation++;
    clearTimeout(this.timer);
    this.resetPrograms();
    this.index.clear();
    this.docs.clear();
    this.disk.clear();
  }
}
