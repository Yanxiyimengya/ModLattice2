import { documented,scanMolang } from './molang';
import { findNodeAtOffset, getNodePath, parseTree, type Node } from 'jsonc-parser';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { CompletionItemKind, type CompletionItem, type Hover } from 'vscode-languageserver-types';
import { display, type Text } from '../../../i18n';
import { checkTrade } from '../trade/diagnostics';
import { documentComments, documentJson } from '../bedrock';
import { BedrockLanguageService } from './mct/lsp/BedrockLanguageService';
import type { WorkspaceIndex } from './mct/lsp/WorkspaceIndex';
import type { IDiagnostic } from './mct/langcore/json/JsonDiagnostics';
import { jsonPattern } from './patterns';
import type { Diagnostic, Position, Range } from '../../../language/protocol';
import { ResourceLinks, nodeRange, walk, property, inside } from './resources';
import { jsonService, schemaKey, componentLimit } from './schema';
import type { Config } from './versions';
import { inspectNative, nativeKind } from '../compatibility/inspect';
import { findingKey } from '../compatibility/finding';
import { checkRecipe } from '../recipes/diagnostics';
import { context } from '../compatibility/target';
import { entityKeys } from '../compatibility/entityKeys';
import { functionIssues } from '../native/commands';
import { format as recipeFormat } from '../recipes/model';
import type { FileEdits, Target } from './scripts';

const convert = (d: IDiagnostic): Diagnostic => ({
  range: { start: { line: d.startLine - 1, character: Math.max(0, d.startColumn - 1) },
    end: { line: d.endLine - 1, character: Math.max(0, d.endColumn - 1) } },
  source: d.source || 'MCT', code: d.code, message: d.message, severity: d.severity,
});
function near(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a !== b && a.slice(i + Number(a.length >= b.length)) === b.slice(i + Number(b.length >= a.length));
}

export class Bedrock {
  readonly mct: BedrockLanguageService;
  readonly links: ResourceLinks;
  constructor(readonly index: WorkspaceIndex, assets: Set<string>, readonly config: Config) {
    this.mct = new BedrockLanguageService(index);
    this.links = new ResourceLinks(index, assets, this.profile);
  }
  private get profile() {
    return { version:this.config.target,platform:this.config.platform,experiments:{...this.config.experiments,
      betaApis:this.config.experiments?.betaApis ?? this.config.beta} };
  }
  private context(file: string, doc: TextDocument) {
    const tree = parseTree(doc.getText());
    const rel = this.links.relative(file);
    const kind = tree?.children?.map(p => p.children?.[0].value).find(k => rel?.startsWith('recipes/')
      ? typeof k === 'string' && k.startsWith('minecraft:recipe_') : k !== 'format_version' && k !== '$schema');
    const key = rel ? schemaKey(rel, kind) : '';
    const format = property(tree, 'format_version');
    const target = context(this.profile,key.startsWith('minecraft:recipe_') ? recipeFormat(format?.value) : format?.value);
    const ctx = jsonService(key, target, !!this.config.preview, this.index.getPackForFile(file)?.type === 'behavior');
    return { ...ctx, tree, key, target, rel, parsed: ctx.service.parseJSONDocument(doc) };
  }
  async complete(file: string, doc: TextDocument, pos: Position): Promise<CompletionItem[]> {
    const row = this.links.at(file, pos);
    const linked = row ? this.links.complete(row) : [];
    if (linked.length) return linked;
    const official = this.mct.getCompletions(file, doc.getText(), pos, doc.languageId);
    if (official.length) return official.filter(i=>!/^(q|query|math)\./i.test(i.label) ||
      documented(this.config.target,i.label)!==false).map(i => {
      const key = i.kind[0].toUpperCase() + i.kind.slice(1);
      const kind = (CompletionItemKind as unknown as Record<string, CompletionItemKind>)[key] ?? CompletionItemKind.Value;
      return { label: i.label, kind, detail: i.detail, documentation: i.documentation,
        insertText: i.insertText, sortText: i.sortText, filterText: i.filterText, deprecated: i.deprecated,
        insertTextFormat: i.isSnippet ? 2 : 1, textEdit: i.replaceRange ? { range: i.replaceRange, newText: i.insertText ?? i.label } : undefined };
    });
    if (!jsonPattern.test(file)) return [];
    const { service, parsed } = this.context(file, doc);
    return (await service.doComplete(doc, pos, parsed))?.items ?? [];
  }
  async hover(file: string, doc: TextDocument, pos: Position): Promise<Hover | null> {
    const row = this.links.at(file, pos);
    if (row) {
      const found = this.links.targets(row);
      if (found.length) return { range: row.range, contents: { kind: 'plaintext',
        value: row.kind + ' · ' + found.map(x => this.index.getPackRelativePath(x.path)).join(', ') } };
    }
    const result = this.mct.getHover(file, doc.getText(), pos, doc.languageId);
    if (result) return { contents: { kind: 'markdown', value: result.sections.map(s =>
      s.isCode ? '```' + (s.language ?? '') + '\n' + s.markdown + '\n```' : s.markdown).join('\n\n') } };
    if (!jsonPattern.test(file)) return null;
    const { service, parsed } = this.context(file, doc);
    return service.doHover(doc, pos, parsed);
  }
  async locations(file: string, doc: TextDocument, pos: Position, refs: boolean, include = true): Promise<Target[]> {
    const row = this.links.at(file, pos);
    if (row) return refs ? this.links.references(row, include) : this.links.targets(row);
    if (refs) {
      const symbol = this.mct.getSymbolAt(file, doc.getText(), pos, doc.languageId);
      return symbol ? this.mct.findReferences(symbol, include) : [];
    }
    return this.mct.getDefinition(file, doc.getText(), pos, doc.languageId).map(loc => {
      const start = { line: loc.line, character: loc.character };
      return { path: loc.path, range: { start, end: start } };
    });
  }
  prepare(file: string, doc: TextDocument, pos: Position) {
    if (this.links.layer(file)) return null;
    const row = this.links.at(file, pos);
    if (row) return !row.native && (row.kind.endsWith('texture') || row.kind === 'item icon') ?
      this.links.targets(row).length === 1 ? { range: row.range, placeholder: row.name } : null : null;
    const symbol = this.mct.prepareRename(file, doc.getText(), pos, doc.languageId);
    return symbol && symbol.kind !== 'function' ? { range: symbol.range, placeholder: symbol.name } : null;
  }
  async rename(file: string, doc: TextDocument, pos: Position, name: string): Promise<FileEdits[]> {
    if (!this.prepare(file, doc, pos)) return [];
    const row = this.links.at(file, pos);
    if (row) {
      if (!/^[\w.:-]+$/.test(name) || this.links.targets({ ...row, name }).length) return [];
      const files = new Map<string, FileEdits>();
      for (const x of this.links.references(row, true)) {
        if (this.links.layer(x.path) || this.links.targets(x).length !== 1) return [];
        const change = files.get(x.path) ?? { path: x.path, edits: [] } as FileEdits;
        change.edits.push({ range: x.range, newText: name });
        files.set(x.path, change);
      }
      return [...files.values()];
    }
    const symbol = this.mct.prepareRename(file, doc.getText(), pos, doc.languageId);
    if (!symbol) return [];
    const result = await this.mct.getRenameEdits(symbol, name, false);
    if (typeof result === 'string') throw Error(result);
    return result.fileRenames.length ? [] : result.changes;
  }
  async diagnostics(file: string, doc: TextDocument, draftIcons?: ReadonlyMap<string,string>) {
    const diagnostics=this.mct.getDiagnostics(file,doc.getText(),doc.languageId);
    if (/\.mcfunction$/i.test(file))
      return functionIssues(doc.getText(),this.profile,this.index.getPackForFile(file)?.minEngineVersion,diagnostics).map(convert)
        .concat(this.links.diagnostics(file));
    const result = diagnostics.map(convert);
    const standalone=file.toLowerCase().endsWith('.molang');
    if (standalone || jsonPattern.test(file)) {
      const extra=scanMolang(doc.getText(),this.config.target,this.index.getPackForFile(file)?.minEngineVersion,
        {standalone,mode:'statement',extraOnly:true});
      result.push(...extra.issues.map(convert));
    }
    if (!jsonPattern.test(file)) return result;
    const { tree, key, service, parsed, rel, fields, subject, target } = this.context(file, doc);
    const syntax = file.endsWith('.jsonc') ? 'ignore' : 'error';
    const comments=documentComments(rel??file)?'ignore':syntax;
    const validation = await service.doValidation(doc, parsed, { comments, trailingCommas: syntax });
    result.push(...validation.map(d => ({ ...d, source: key ? 'Bedrock JSON' : 'JSON' })));
    if (!tree) return result;
    const add = (node: Node | undefined, message: Text, code: string, severity: 1 | 2 = 2, finding?: string) => {
      if (node) result.push({ source: 'Bedrock', range: nodeRange(doc, node), code, severity, message:display(message,'en-US'),
        data:typeof message==='string'?undefined:{localized:message,...(finding?{finding}:{})} });
    };
    const kind = nativeKind(rel ?? '', this.index.getPackForFile(file)?.type === 'behavior');
    if (kind) {
      let value;
      try { value = documentJson(rel??file,doc.getText()); } catch { return result; }
      const point = (keys:(string|number)[])=>{
        const path=[...keys];
        while (path.length && !property(tree,...path)) path.pop();
        return property(tree,...path) ?? tree;
      };
      // The command service can underline the token inside a quoted NPC
      // command. Keep that range instead of reporting its entire string too.
      const commands=new Set<string>();
      if(kind==='dialogue') for(const d of result){
        if(d.source!=='MCTools'||d.code!=='UNKNOWN_COMMAND')continue;
        const field=findNodeAtOffset(tree,doc.offsetAt(d.range.start));
        if(field?.type==='string'&&doc.offsetAt(d.range.end)<=field.offset+field.length)
          commands.add(JSON.stringify([field.offset,d.severity,d.message]));
      }
      if (kind==='trade') {
        for (const i of checkTrade(value,this.profile,id => this.links.hasTradeItem(file,id)))
          add(point(i.path),i.message,'trade',i.warning ? 2 : 1);
      } else if (kind==='recipe') {
        for (const i of checkRecipe(value,this.profile))
          add(point(i.path),i.message,'recipe',i.level==='error'?1:2);
      } else for (const i of inspectNative(kind,value,this.profile,undefined,rel)) {
        // A misspelled component already has an actionable spelling diagnostic below.
        if (i.code==='unverified' && fields && i.path.length && !Object.hasOwn(fields,String(i.path.at(-1)))) continue;
        const value=point(i.path);
        if(commands.size&&i.message.key==='native.commandLine'&&
          commands.has(JSON.stringify([value.offset,i.level==='error'?1:2,i.message.params?.reason])))continue;
        const componentKey=kind==='entity'&&i.code==='component-version'&&value.parent?.type==='property'
          ? value.parent.children?.[0] : undefined;
        add(componentKey??value,i.message,i.code,i.level==='error'?1:2,
          i.level==='warning' ? findingKey(i.path,i.message) : undefined);
      }
    }
    if (fields && subject) walk(tree, n => {
      if (n.type !== 'property' || !n.children) return;
      const k = n.children[0], keys = getNodePath(k);
      if (keys.at(-2) !== 'components' && keys.at(-3) !== 'component_groups') return;
      const name = String(k.value);
      if (subject==='entity' && entityKeys(target)?.patterns.some(re=>re.test(name))) return;
      if (!componentLimit(subject,name,target) && name.startsWith('minecraft:') && !Object.hasOwn(fields, name))
        add(k, 'Unrecognized ' + subject + ' component ' + name + ' in the local catalog.', 'component');
    });
    return result.concat(this.links.diagnostics(file,draftIcons));
  }
  fixes(file: string, doc: TextDocument, r: Range) {
    const text = doc.getText();
    const issues = this.mct.getDiagnostics(file, text, doc.languageId).filter(d => {
      const range = convert(d).range;
      return inside(r.start, range) || inside(range.start, r);
    });
    const actions = this.mct.getCodeActions(file, text, issues, doc.languageId, ['quickfix'])
      .filter(a => a.edits?.length && !a.command && !(file.endsWith('.json') && a.edits.some(e => e.newText.includes('//'))))
      .map(a => ({ title: a.title, changes: [{ path: file, edits: a.edits! }] }));
    if (jsonPattern.test(file)) {
      const { fields, tree, rel } = this.context(file, doc);
      const kind = nativeKind(rel ?? '', this.index.getPackForFile(file)?.type === 'behavior');
      const format = property(tree,'format_version');
      if (tree && kind && format?.type==='string') {
        // Offer a single version-token change only when the new document passes the same gates.
        // The existing workspace edit preview owns confirmation, conflicts, undo and saving.
        let data;
        try { data = documentJson(rel??file,text); } catch { return actions; }
        const inspect = (value:Record<string,unknown>) => kind==='recipe' ? checkRecipe(value,this.profile) : inspectNative(kind,value,this.profile);
        for (const issue of inspect(data)) {
          if (issue.level!=='error' || typeof issue.message==='string' || issue.message.key!=='compatibility.format') continue;
          const required = issue.message.params?.required;
          const node = property(tree,...issue.path);
          if (typeof required!=='string' || !node || !inside(r.start,nodeRange(doc,node.parent ?? node))) continue;
          if (inspect({...data,format_version:required}).some(i=>i.level==='error')) continue;
          actions.push({title:'format_version '+format.value+' → '+required,changes:[{path:file,
            edits:[{range:nodeRange(doc,format),newText:JSON.stringify(required)}]}]});
          break;
        }
      }
      if (tree && fields) walk(tree, n => {
        if (n.type !== 'property' || !n.children) return;
        const key = n.children[0], name = String(key.value);
        if (getNodePath(key).at(-2) !== 'components' || !inside(r.start, nodeRange(doc, key)) ||
          !name.startsWith('minecraft:') || Object.hasOwn(fields, name)) return;
        const matches = Object.keys(fields).filter(k => near(name, k) && !property(n.parent, k));
        if (matches.length === 1) actions.push({ title: name + ' → ' + matches[0], changes: [{ path: file,
          edits: [{ range: nodeRange(doc, key), newText: JSON.stringify(matches[0]) }] }] });
      });
    }
    return actions;
  }
}
