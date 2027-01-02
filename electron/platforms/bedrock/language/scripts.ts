import ts from 'typescript';
import { scriptSpecifier } from '../../../vfs/scripts';
import {bridgeMember,javaTypes,coreTypes,scriptMarker} from '../../../application/scriptApi';
import {resourceIds,resourceKind} from '../../../application/scriptResources';
import {validateBridge} from '../workspace/scriptValidation';
import {enumNames} from '../workspace/scriptCommands';
import {networkNames} from '../workspace/scriptNetwork';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { CompletionItemKind as Kind, type CompletionItem, type Hover, type SignatureHelp } from 'vscode-languageserver-types';
import { type Diagnostic, type Position, type Range, type TextEdit } from '../../../language/protocol';
import { compatibleUI, dependencies, readType, type Selection } from './versions';
import {release} from '../compatibility/target';

type Doc = TextDocument;
export type FileEdits = { path: string; edits: TextEdit[] };
export type Target = { path: string; range: Range };
const settings: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ['lib.es2020.d.ts'], types: [], allowJs: true, checkJs: true, skipLibCheck: true,
  noEmit: true, noUncheckedSideEffectImports: true, isolatedModules: true, moduleDetection: ts.ModuleDetectionKind.Force, strictNullChecks: true,
};
const preferences: ts.UserPreferences = {
  includeCompletionsForModuleExports: true, includeCompletionsWithInsertText: true, includeCompletionsWithSnippetText: true,
  importModuleSpecifierPreference: 'relative', importModuleSpecifierEnding: 'js', quotePreference: 'single',
  allowTextChangesInNewFiles: false, providePrefixAndSuffixTextForRename: true,
};
const format = { ...ts.getDefaultFormatCodeSettings(), tabSize: 2, indentSize: 2, convertTabsToSpaces: true };
const display = ts.displayPartsToString;
const kind: Record<string, Kind> = {
  method: Kind.Method, function: Kind.Function, property: Kind.Property, class: Kind.Class, interface: Kind.Interface,
  const: Kind.Constant, enum: Kind.Enum, 'enum member': Kind.EnumMember, keyword: Kind.Keyword, module: Kind.Module,
  alias: Kind.Reference, type: Kind.TypeParameter, var: Kind.Variable, let: Kind.Variable, getter: Kind.Property,
};
const docText = (item: { documentation?: ts.SymbolDisplayPart[]; tags?: ts.JSDocTagInfo[] }) =>
  [display(item.documentation), ...item.tags?.map(t => '**@' + t.name + '** ' + display(t.text)) ?? []].join('\n\n');
const range = (doc: Doc, span: ts.TextSpan) => ({
  start: doc.positionAt(span.start), end: doc.positionAt(span.start + span.length),
});
const libs = new Map<string, string>();
function standard(name: string) {
  if (!libs.has(name)) {
    const folder = dirname(ts.getDefaultLibFilePath(settings));
    const text = readFileSync(join(folder, name), 'utf8');
    libs.set(name, text);
    for (const ref of text.matchAll(/<reference lib="([a-z0-9.]+)"/g)) standard('lib.' + ref[1] + '.d.ts');
  }
}
const SDK = '/__bedrock__/';
const es = '/__es__/';

// One compiler per pack. The host cannot load tsconfig plugins, user node_modules or arbitrary lib references.
export class Scripts {
  private service: ts.LanguageService;
  private files = new Map<string, Doc>();
  private snapshots = new WeakMap<Doc, ts.IScriptSnapshot>();
  private version = 0;
  private readonly implicitUI:boolean;
  private rootFiles: string[] = [];
  private host: ts.LanguageServiceHost;
  constructor(readonly root: string, readonly types: Selection, files: Map<string, Doc>,
    private readonly scopes:ReadonlyMap<string,string>=new Map()) {
    standard('lib.es2020.d.ts');
    const add = (name: string, text: string, include = true) => {
      this.files.set(name, TextDocument.create(name, 'typescript', 1, text));
      if (include) this.rootFiles.push(name);
    };
    for (const [name, text] of libs) add(es + name, text, false);
    const javaFiles=[...files].filter(([path,doc])=>{
      const scope=scopes.get(path)??scriptMarker(doc.getText());return scope&&scope!=='common'&&scope!=='bedrock';
    });
    add(SDK+'core.d.ts',coreTypes);
    let implicitUI=false;
    if(javaFiles.length){
      add(SDK+'java.d.ts',javaTypes);
      // Java-only modules may use the UI bridge without pinning server-ui
      // in the native Bedrock manifest. Never make that pin implicit for BP.
      const ui='@minecraft/server-ui',sdk=release(types.target);
      // Java modules have no mandatory main.js. Supply the SDK for standalone
      // editing and completion, even before the first UI import is typed.
      if(javaFiles.length===files.size&&sdk?.server&&!types.selected.has('@minecraft/server')&&!types.issues.length){
        this.types=types=dependencies(JSON.stringify({dependencies:[
          {module_name:'@minecraft/server',version:sdk.server}
        ]}),{target:types.target});
      }
      if(sdk?.ui&&!types.selected.has(ui)){
        const server=types.selected.get('@minecraft/server')?.version??sdk.server;
        const selection=dependencies(JSON.stringify({dependencies:[
          {module_name:'@minecraft/server',version:server},
          {module_name:ui,version:compatibleUI({target:types.target},server)}
        ]}),{target:types.target});
        const row=selection.selected.get(ui);
        if(row){add(SDK+'java-ui.d.ts',"declare module '"+ui+"' {\n"+readType(row)+"\n}");implicitUI=true;}
      }
    }
    this.implicitUI=implicitUI;
    add(SDK + 'globals.d.ts', 'declare const console: { log(...data: unknown[]): void; warn(...data: unknown[]): void; error(...data: unknown[]): void };');
    for (const item of types.selected.values()) {
      add(SDK + item.file.slice(0, -3), "declare module '" + item.name + "' {\n" + readType(item) + '\n}');
    }
    if (types.support) add(SDK + 'common.d.ts', readType(types.support), false);
    if (types.vanilla && [...types.selected.values()].some(e => '@minecraft/vanilla-data' in e.requires)) {
      const data: Record<string, string> = JSON.parse(readType(types.vanilla));
      for (const [file, source] of Object.entries(data)) add(SDK + 'vanilla/' + file, source, false);
    }
    for (const [file, doc] of files) {
      this.files.set(file, doc);
      this.rootFiles.push(file);
    }
    const readFile = (name: string) => this.files.get(name)?.getText();
    const fileExists = (name: string) => this.files.has(name);
    this.host = {
      getCompilationSettings: () => settings, getCurrentDirectory: () => root,
      getDefaultLibFileName: () => es + 'lib.es2020.d.ts',
      getScriptFileNames: () => this.rootFiles, getProjectVersion: () => String(this.version),
      getScriptVersion: f => String(this.files.get(f)?.version ?? 0),
      getScriptSnapshot: f => {
        const doc = this.files.get(f);
        if (!doc) return;
        let snap = this.snapshots.get(doc);
        if (!snap) {
          snap = ts.ScriptSnapshot.fromString(doc.getText());
          this.snapshots.set(doc, snap);
        }
        return snap;
      },
      fileExists, readFile,
      resolveModuleNames: (names, from) => names.map(name => {
        if (from.startsWith(SDK)) {
          const target = name === '@minecraft/common' ? SDK + 'common.d.ts' :
            name === '@minecraft/vanilla-data' ? SDK + 'vanilla/index.d.ts' : '';
          if (fileExists(target)) return { resolvedFileName: target, extension: ts.Extension.Dts };
        }
        if (from.startsWith(this.root+'/scripts/')&&scriptSpecifier(name))name=this.root+name;
        else if (!/^\.\.?\//.test(name)) return;
        const found = ts.resolveModuleName(name, from, settings, { fileExists, readFile }).resolvedModule;
        if (found && (from.startsWith(SDK) || !found.resolvedFileName.startsWith('/__'))) return found;
      }),
    };
    this.service = ts.createLanguageService(this.host);
  }
  dispose() { this.service.dispose(); this.files.clear(); }
  // Share the already parsed project tree with the local script audit.
  projectSource(file:string){
    return this.files.has(file)&&file.startsWith('/pack/')?this.service.getProgram()?.getSourceFile(file):undefined;
  }
  update(file: string, doc: Doc) {
    this.version++;
    this.files.set(file, doc);
  }
  declaration(file: string) { return file.startsWith(SDK) ? this.files.get(file)?.getText() : undefined; }
  // Only reject diagnostics attributable to the selected SDK. Ordinary project errors stay in the editor.
  apiError(file:string) {
    const program = this.service.getProgram();
    const source = program?.getSourceFile(file);
    if (!program || !source) return;
    const checker = program.getTypeChecker();
    const fromSdk = (node:ts.Expression) => checker.getTypeAtLocation(node).getSymbol()?.declarations?.some(
      d=>d.getSourceFile().fileName.startsWith(SDK));
    for (const d of this.service.getSemanticDiagnostics(file)) {
      if (d.start===undefined || ![2305,2307,2339,2551,2614,2694,2724].includes(d.code)) continue;
      const offset = d.start;
      function direct(node:ts.Node):boolean {
        if (offset<node.pos || offset>=node.end) return false;
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
          const spec=node.moduleSpecifier;
          return !!spec && ts.isStringLiteral(spec) && (spec.text.startsWith('@minecraft/')||spec.text==='@modlattice/core');
        }
        if (ts.isPropertyAccessExpression(node) && node.name.getStart(source)===offset && fromSdk(node.expression)) return true;
        return !!ts.forEachChild(node,n=>direct(n) || undefined);
      }
      if (direct(source)) return {line:source.getLineAndCharacterOfPosition(offset).line+1,
        message:ts.flattenDiagnosticMessageText(d.messageText,'\n')};
    }
  }
  diagnostics(file: string): Diagnostic[] {
    const doc = this.files.get(file)!;
    const all = [...this.service.getSyntacticDiagnostics(file), ...this.service.getSemanticDiagnostics(file)];
    const result: Diagnostic[] = all.map(d => ({
      range: range(doc, { start: d.start ?? 0, length: d.length ?? 1 }),
      message: ts.flattenDiagnosticMessageText(d.messageText, '\n'), code: d.code,
      source: 'TypeScript', severity: d.category === ts.DiagnosticCategory.Error ? 1 : 2,
    }));
    const source = this.service.getProgram()?.getSourceFile(file);
    const scope=this.scopes.get(file)??(source&&scriptMarker(source.text));
    if(scope&&scope!=='bedrock'&&source){
      validateBridge(source,(node,reason)=>{
        result.push({range:range(doc,{start:node.getStart(source),length:node.getWidth(source)}),
          message:reason,source:'ModLattice Java',code:'java-script-api',severity:1});
      },this.service.getProgram()!.getTypeChecker(),true,undefined,scope);
    }
    for (const node of source?.statements ?? []) {
      if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) continue;
      const spec = node.moduleSpecifier;
      if(this.implicitUI&&spec&&ts.isStringLiteral(spec)&&spec.text==='@minecraft/server-ui'&&(!scope||scope==='common'||scope==='bedrock'))
        result.push({range:range(doc,{start:spec.getStart(source),length:spec.getWidth(source)}),
          code:'missing-ui-pin',message:'Missing @minecraft/server-ui dependency',source:'Bedrock Script',severity:1});
      if(spec&&ts.isStringLiteral(spec)&&spec.text==='@modlattice/java'&&(!scope||scope==='common'||scope==='bedrock'))
        result.push({range:range(doc,{start:spec.getStart(source),length:spec.getWidth(source)}),
          code:'java-scope',message:'@modlattice/java',source:'ModLattice Java',severity:1});
      if (!spec || !ts.isStringLiteral(spec) || (ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly : node.isTypeOnly) || !spec.text.startsWith('.')) continue;
      if (!/\.[cm]?js$/i.test(spec.text)) result.push({
        range: range(doc, { start: spec.getStart(source), length: spec.getWidth(source) }), code: 'runtime-extension',
        message: 'Use the emitted .js path. Export preserves module specifiers.', source: 'Bedrock Script', severity: 2,
      });
    }
    return result;
  }
  private receiver(file:string,offset:number,forCompletion=false){
    const program=this.service.getProgram(),source=program?.getSourceFile(file);
    if(!program||!source)return;
    const scope=this.scopes.get(file)??scriptMarker(source.text);
    if(forCompletion&&(!scope||scope==='bedrock'))return;
    const checker=program.getTypeChecker();
    let owner:ts.Symbol|undefined;
    function visit(node:ts.Node){
      if(offset<node.pos||offset>node.end)return;
      if(ts.isPropertyAccessExpression(node)&&offset>=node.name.pos){
        const type=checker.getNonNullableType(checker.getTypeAtLocation(node.expression)).getSymbol();
        if(type?.declarations?.some(d=>d.getSourceFile().fileName.startsWith(SDK)))owner=type;
      }
      ts.forEachChild(node,visit);
    }
    visit(source);
    return owner;
  }
  complete(file: string, pos: Position): CompletionItem[] {
    const doc = this.files.get(file)!;
    const offset = doc.offsetAt(pos);
    const program=this.service.getProgram(),source=program?.getSourceFile(file);
    if(source&&(source.text.includes('@modlattice/core')||(this.scopes.get(file)??scriptMarker(source.text))==='common')){
      function ids(node:ts.Node):CompletionItem[]|undefined{
        if(offset<node.pos||offset>node.end)return;
        if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)){
          const kind=resourceKind(node.expression.name.text),arg=node.arguments[0];
          if(kind&&arg&&ts.isStringLiteralLike(arg)&&offset>arg.getStart()&&offset<arg.end){
            const span=range(doc,{start:arg.getStart()+1,length:arg.getWidth()-2});
            return resourceIds[kind].map(id=>({label:id,kind:Kind.Value,insertText:id,
              textEdit:{range:span,newText:id},data:{resourceId:true}}));
          }
        }
        return ts.forEachChild(node,ids);
      }
      const choices=ids(source);
      if(choices)return choices;
    }
    if(program&&source?.text.includes('@modlattice/java')){
      const names=networkNames(source,offset,program,f=>this.scopes.get(f.fileName)??scriptMarker(f.text));
      if(names?.choices.size)return [...names.choices].map(([id,detail])=>({
        label:id,kind:Kind.Value,detail:'Java · '+detail,insertText:id,
        textEdit:{range:range(doc,names.span),newText:id},data:{networkId:true}
      }));
    }
    if(program&&source&&source.text.includes('registerEnum')){
      const choices=enumNames(source,offset,program.getTypeChecker());
      if(choices?.ids.size)return [...choices.ids].map(id=>({
        label:id,kind:Kind.EnumMember,detail:'CustomCommandParamType.Enum',insertText:id,
        textEdit:{range:range(doc,choices.span),newText:id},data:{commandEnum:true}
      }));
    }
    const items = this.service.getCompletionsAtPosition(file, offset, preferences);
    const type=items?.isMemberCompletion?this.receiver(file,offset,true):undefined;
    const owner=type?.name;
    return (items?.entries ?? []).filter(e => !e.source?.startsWith('/__')).map(e => {
      const text = e.insertText ?? e.name;
      const span = e.replacementSpan ?? items?.optionalReplacementSpan;
      const status=owner&&bridgeMember(owner,e.name);
      const support=status==='context'&&type&&type.flags&(ts.SymbolFlags.Class|ts.SymbolFlags.Enum)?'unmapped':status;
      const platform=support==='mapped'?(owner?.startsWith('Java')?'Java':'Bedrock + Java'):
        support==='unmapped'?'Bedrock':support==='literal'?'Java · literal':'';
      return { label: e.name, kind: kind[e.kind] ?? Kind.Variable, sortText: support==='unmapped'?'z'+e.sortText:e.sortText,
        labelDetails:platform?{description:platform}:undefined,
        detail: platform || (e.source ? '↳ ' + e.source : e.kind), insertText: text, filterText: e.filterText,
        textEdit: span ? { range: range(doc, span), newText: text } : undefined,
        insertTextFormat: e.isSnippet ? 2 : 1, data: { offset, source: e.source, data: e.data } };
    });
  }
  resolve(file: string, item: CompletionItem): CompletionItem {
    if(item.data?.commandEnum||item.data?.networkId||item.data?.resourceId)return item;
    const { offset, source, data } = item.data;
    const detail = this.service.getCompletionEntryDetails(file, offset, item.label, format, source, preferences, data);
    if (!detail) return item;
    const prefix=/^(Bedrock|Java)/.test(item.detail??'')?item.detail+' · ':'';
    return { ...item, detail: prefix+display(detail.displayParts), documentation: { kind: 'markdown', value: docText(detail) },
      additionalTextEdits: detail.codeActions?.flatMap(a => this.edits(a.changes)
        .filter(change => change.path === file).flatMap(change => change.edits)) };
  }
  hover(file: string, pos: Position): (Hover & {apiMember?:string}) | null {
    const doc = this.files.get(file)!;
    const offset=doc.offsetAt(pos);
    const info = this.service.getQuickInfoAtPosition(file, offset);
    // TypeScript displays the declaring class for inherited methods. Retain the
    // actual receiver for narrower platform bindings such as Player.playAnimation.
    const owner=info&&this.receiver(file,offset);
    const apiMember=owner&&info?owner.name+'.'+doc.getText(range(doc,info.textSpan)):undefined;
    return info ? { apiMember,range: range(doc, info.textSpan), contents: { kind: 'markdown',
      value: '```ts\n' + display(info.displayParts) + '\n```\n\n' + docText(info) } } : null;
  }
  signature(file: string, pos: Position): SignatureHelp | null {
    const help = this.service.getSignatureHelpItems(file, this.files.get(file)!.offsetAt(pos), undefined);
    if (!help) return null;
    return { activeSignature: help.selectedItemIndex, activeParameter: help.argumentIndex,
      signatures: help.items.map(i => ({
        label: display(i.prefixDisplayParts) + i.parameters.map(p => display(p.displayParts))
          .join(display(i.separatorDisplayParts)) + display(i.suffixDisplayParts),
        documentation: docText(i), parameters: i.parameters.map(p => ({
          label: display(p.displayParts), documentation: display(p.documentation),
        })),
      })) };
  }
  symbols(file:string,query:string) {
    const doc=this.files.get(file)!;
    const result:{name:string;kind:string;range:Range}[]=[];
    function visit(node:ts.NavigationTree) {
      if (node!==tree && node.text.toLowerCase().includes(query))
        result.push({name:node.text,kind:node.kind,range:range(doc,node.nameSpan??node.spans[0])});
      for (const child of node.childItems??[]) visit(child);
    }
    const tree=this.service.getNavigationTree(file);
    visit(tree);
    return result;
  }
  locations(file: string, pos: Position, refs: boolean, include = true): Target[] {
    const offset = this.files.get(file)!.offsetAt(pos);
    const found = refs ? this.service.findReferences(file, offset)?.flatMap(r =>
      r.references.filter(x => include || !x.isDefinition)) : this.service.getDefinitionAtPosition(file, offset);
    return (found ?? []).flatMap(d => {
      const doc = this.files.get(d.fileName);
      return doc && !d.fileName.startsWith(es) ? [{ path: d.fileName, range: range(doc, d.textSpan) }] : [];
    });
  }
  prepare(file: string, pos: Position) {
    const doc = this.files.get(file)!;
    const info = this.service.getRenameInfo(file, doc.offsetAt(pos), { allowRenameOfImportPath: false });
    if (!info.canRename || info.fileToRename) return null;
    return { range: range(doc, info.triggerSpan), placeholder: info.displayName };
  }
  rename(file: string, pos: Position, name: string): FileEdits[] {
    if (!this.prepare(file, pos) || !/^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u.test(name)) return [];
    const scanner = ts.createScanner(ts.ScriptTarget.ES2020, false, ts.LanguageVariant.Standard, name);
    if (scanner.scan() !== ts.SyntaxKind.Identifier) return [];
    let offset = this.files.get(file)!.offsetAt(pos);
    const info = this.service.getRenameInfo(file, offset, { allowRenameOfImportPath: false });
    const defs = this.service.getDefinitionAtPosition(file,offset);
    // Follow an unaliased import to its project export. Keep explicit aliases and SDK imports local.
    if (info.canRename && info.kind === ts.ScriptElementKind.alias && defs?.length === 1) {
      const def = defs[0];
      if (def.name === info.displayName && !def.fileName.endsWith('.d.ts') && this.files.has(def.fileName)) {
        file = def.fileName;
        offset = def.textSpan.start;
      }
    }
    const targets = this.service.findRenameLocations(file, offset, false, false, preferences);
    const result = new Map<string, TextEdit[]>();
    const program = this.service.getProgram();
    const checker = program?.getTypeChecker();
    for (const loc of targets ?? []) {
      const path = loc.fileName;
      if (path.startsWith('/__') || !this.files.has(path) || path.endsWith('.d.ts')) return [];
      const source = program?.getSourceFile(path);
      if (source && checker) {
        const token = loc.textSpan.start;
        let node: ts.Node = source;
        while (true) {
          const child: ts.Node | undefined = ts.forEachChild(node, n => n.getStart(source) <= token && n.end > token ? n : undefined);
          if (!child) break;
          node = child;
        }
        if (checker.resolveName(name, node, ts.SymbolFlags.Value | ts.SymbolFlags.Type | ts.SymbolFlags.Namespace, false)) return [];
      }
      const edits = result.get(path) ?? [];
      edits.push({ range: range(this.files.get(path)!, loc.textSpan), newText: (loc.prefixText ?? '') + name + (loc.suffixText ?? '') });
      result.set(path, edits);
    }
    return [...result].map(([path, edits]) => ({ path, edits }));
  }
  private edits(changes: readonly ts.FileTextChanges[]): FileEdits[] {
    if (changes.some(c => c.isNewFile || !this.files.has(c.fileName) || c.fileName.startsWith('/__'))) return [];
    return changes.map(c => ({ path: c.fileName, edits: c.textChanges.map(t => ({
      range: range(this.files.get(c.fileName)!, t.span), newText: t.newText,
    })) }));
  }
  fixes(file: string, at: Range) {
    const doc = this.files.get(file)!;
    const start = doc.offsetAt(at.start), end = doc.offsetAt(at.end);
    return this.diagnostics(file).flatMap(d => {
      const a = doc.offsetAt(d.range.start), b = doc.offsetAt(d.range.end);
      if (b < start || a > end || typeof d.code !== 'number') return [];
      return this.service.getCodeFixesAtPosition(file, a, b, [d.code], format, preferences)
        .filter(f => !f.commands?.length).map(f => ({ title: f.description, changes: this.edits(f.changes) }));
    });
  }
  format(file: string, tabSize: number, insertSpaces: boolean) {
    return this.service.getFormattingEditsForDocument(file, { ...format, tabSize, indentSize: tabSize, convertTabsToSpaces: insertSpaces })
      .map(e => ({ range: range(this.files.get(file)!, e.span), newText: e.newText }));
  }
}
