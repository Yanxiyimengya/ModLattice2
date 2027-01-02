import { editor, languages, Uri, type CancellationToken, type IDisposable, type IRange } from 'monaco-editor/editor/editor.api.js';
import { t } from '../../electron/i18n';
import type { Message, Plan, Query, QueryResults } from '../../electron/language/protocol';
import { edit, position, range, selection } from './language';

type Model = editor.ITextModel;
type Extra = Partial<Extract<Message, { type: 'query' }>>;
type Result = QueryResults['resolve'];
type Suggestion = languages.CompletionItem & { original: Result; model: Model; version: number };
const kinds = languages.CompletionItemKind;
const completionKinds = [kinds.Text, kinds.Text, kinds.Method, kinds.Function, kinds.Constructor,
  kinds.Field, kinds.Variable, kinds.Class, kinds.Interface, kinds.Module, kinds.Property, kinds.Unit,
  kinds.Value, kinds.Enum, kinds.Keyword, kinds.Snippet, kinds.Color, kinds.File, kinds.Reference, kinds.Folder,
  kinds.EnumMember, kinds.Constant, kinds.Struct, kinds.Event, kinds.Operator, kinds.TypeParameter];
function markdown(input: string | { value: string }) {
  const text = typeof input === 'string' ? input : input.value;
  // Untrusted JSDoc may include Markdown. Never make commands, HTML or remote images executable.
  return { value: text.replace(/!\[/g, '\\!['), isTrusted: false, supportHtml: false };
}
function suggestion(item: Result, fallback: IRange) {
  const change = item.textEdit;
  return { label: item.labelDetails ? {label:item.label,...item.labelDetails} : item.label, kind: completionKinds[item.kind ?? 1], detail: item.detail,
    documentation: item.documentation && markdown(item.documentation), sortText: item.sortText, filterText: item.filterText,
    insertText: change?.newText ?? item.insertText ?? item.label,
    insertTextRules: item.insertTextFormat === 2 ? languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
    range: change ? selection('range' in change ? change.range : change.replace) : fallback,
    additionalTextEdits: item.additionalTextEdits?.map(edit), preselect: item.preselect,
    tags: item.deprecated ? [languages.CompletionItemTag.Deprecated] : undefined };
}
interface Host {
  session: string; root: string;
  address(path:string):string;
  alias(path:string):string;
  paths():Iterable<string>;
  document(path: string): Model | undefined;
  navigate(path: string, range?: IRange): Promise<void>;
  apply(origin: string, plan: Plan, forRename?: boolean): Promise<languages.WorkspaceEdit | undefined>;
  error(reason: unknown): void;
}
export function connectLanguage(host: Host) {
  let disposed = false, next = 0;
  const active = new Set<number>();
  const temporary = new Set<Model>();
  const root = Uri.file(host.root).path.replace(/\/$/, '') + '/';
  const uri = (path:string)=>{
    if(path.startsWith('ml-types:'))return Uri.parse(path);
    const address=host.address(path);
    return address.startsWith('/')?Uri.from({scheme:'modlattice',authority:host.session,path:address}):
      Uri.from({scheme:'file',path:root+path});
  };
  const relative = (resource: Uri) => {
    if (resource.scheme === 'ml-types') return resource.toString(true);
    if(resource.scheme==='modlattice'&&resource.authority===host.session){
      const alias=host.alias(resource.path);
      return alias===resource.path?undefined:alias;
    }
    if (resource.scheme !== 'file' || resource.authority || !resource.path.toLowerCase().startsWith(root.toLowerCase())) return;
    const path = resource.path.slice(root.length);
    return path.split('/').every(s => s && s !== '..' && s !== '.' && !/[\\:]/.test(s)) ? path : undefined;
  };
  const send = (m: Message) => window.desktop.language(host.session,m);
  async function query<K extends Query>(model: Model, method: K, token: CancellationToken, extra: Extra) {
    const path = relative(model.uri);
    if (!path || disposed || host.document(path) !== model || token.isCancellationRequested || path.startsWith('ml-types:')) return;
    const id = ++next, version = model.getVersionId();
    active.add(id);
    const cancel = token.onCancellationRequested(() => void send({ type: 'cancel', id }).catch(() => {}));
    try {
      const result = await send({ ...extra, type: 'query', method, path, version, id });
      if (!disposed && !token.isCancellationRequested && !model.isDisposed() && version === model.getVersionId()) {
        return (result ?? undefined) as QueryResults[K] | undefined;
      }
    } catch (e) {
      if (!disposed && !token.isCancellationRequested) host.error(e);
    } finally {
      cancel.dispose();
      active.delete(id);
    }
  }
  async function declaration(path: string) {
    return await send({ type: 'query', id: ++next, method: 'declaration', path, version: 0 }) as string | null;
  }
  function cleanup() {
    for (const model of temporary) {
      const path = relative(model.uri)!;
      if (host.document(path) === model) temporary.delete(model);
      else if (disposed || model.isDisposed() || !model.isAttachedToEditor()) {
        temporary.delete(model);
        model.dispose();
      }
    }
  }
  async function targets(rows: QueryResults['definition'] | undefined, peek: boolean, token: CancellationToken) {
    if (!rows || token.isCancellationRequested) return [];
    cleanup();
    const found = rows.flatMap(row => {
      const path = relative(Uri.parse(row.uri));
      return path ? [{ uri: uri(path), range: selection(row.range) }] : [];
    });
    // The standalone peek widget only resolves existing models. Never create extra tabs for previews.
    if (peek || found.length > 1) {
      const paths = new Set(found.map(f => relative(f.uri)!));
      await Promise.all([...paths].slice(0, 80).map(async path => {
        const resource = uri(path);
        if (editor.getModel(resource)) return;
        const text = path.startsWith('ml-types:') ? await declaration(path) :
          (await window.desktop.readDocument(host.session, path)).content;
        if (!disposed && !token.isCancellationRequested && text != null && !editor.getModel(resource))
          temporary.add(editor.createModel(text,'plaintext',resource));
      }));
    }
    return found;
  }
  const providers: IDisposable[] = [];
  const supported = ['javascript','typescript','mcfunction','molang','minecraft-lang','json'];
  const command = 'modlattice.apply.' + host.session;
  providers.push(editor.registerCommand(command, (_, path: string, plan: Plan) => host.apply(path,plan)),
    editor.registerEditorOpener({
      async openCodeEditor(_, resource, at) {
        const path = relative(resource);
        if (!path || disposed) return false;
        await host.navigate(path, at && ('startColumn' in at ? at : {
          startLineNumber: at.lineNumber, endLineNumber: at.lineNumber, startColumn: at.column, endColumn: at.column,
        }));
        return true;
      },
    }));
  for (const id of supported) {
    const script = id === 'javascript' || id === 'typescript';
    providers.push(languages.registerCompletionItemProvider(id, {
      triggerCharacters: script ? ['.', "'", '"','/'] : id === 'json' ? ['"', ':', '.', '/'] : ['.', ' ', ':', '@', '='],
      async provideCompletionItems(model, p, _, token) {
        if((script||id==='json')&&relative(model.uri)){
          const head=model.getLineContent(p.lineNumber).slice(0,p.column-1);
          const prefix=(script?/(?:\bfrom|\bimport\s*\(?)\s*["'](\/[^"']*)$/:/[:\[]\s*"(\/[^"]*)$/).exec(head)?.[1];
          if(prefix){
            const range={startLineNumber:p.lineNumber,endLineNumber:p.lineNumber,startColumn:p.column-prefix.length,endColumn:p.column};
            const suggestions:languages.CompletionItem[]=[];
            for(const path of host.paths()){
              if(!path.startsWith(prefix)||!(script?/^\/scripts\/.+\.[jt]s$/:/^\/textures\/.+\.(png|tga)$/i).test(path))continue;
              suggestions.push({label:path,kind:kinds.File,insertText:path,range});
              if(suggestions.length===150)break;
            }
            if(suggestions.length)return {suggestions,incomplete:suggestions.length===150};
          }
        }
        const version = model.getVersionId();
        const rows = await query(model, 'completion', token, { position: position(p) });
        if (!rows) return;
        const word = model.getWordUntilPosition(p);
        const fallback = { startLineNumber: p.lineNumber, endLineNumber: p.lineNumber,
          startColumn: word.startColumn, endColumn: p.column };
        return { suggestions: rows.map(item => ({ ...suggestion(item, fallback), original: item, model, version })) };
      },
      async resolveCompletionItem(value, token) {
        const { model, original, version } = value as Suggestion;
        if (!original?.data?.doc || model.isDisposed() || model.getVersionId() !== version) return value;
        const resolved = await query(model,'resolve',token,{ item: original });
        return resolved ? Object.assign(value, suggestion(resolved, value.range as IRange)) : value;
      },
    }), languages.registerHoverProvider(id, {
      async provideHover(model, p, token) {
        const data = await query(model,'hover',token,{ position: position(p) });
        if (!data) return;
        const items = Array.isArray(data.contents) ? data.contents : [data.contents];
        return { contents: items.map(markdown), range: data.range && selection(data.range) };
      },
    }), languages.registerSignatureHelpProvider(id, {
      signatureHelpTriggerCharacters: script ? ['(', ','] : [' ', '(', ','],
      async provideSignatureHelp(model, p, token) {
        const data = await query(model,'signatureHelp',token,{ position: position(p) });
        if (!data) return;
        return { value: { activeSignature: data.activeSignature ?? 0, activeParameter: data.activeParameter ?? 0,
          signatures: data.signatures.map(s => ({ label: s.label, documentation: s.documentation && markdown(s.documentation),
            parameters: s.parameters?.map(x => ({ label: x.label, documentation: x.documentation && markdown(x.documentation) })) ?? [] })) },
          dispose() {} };
      },
    }), languages.registerDefinitionProvider(id, {
      async provideDefinition(m,p,token) {
        if(script&&relative(m.uri))for(const match of m.getLineContent(p.lineNumber).matchAll(/["'](\/scripts\/[^"']+)["']/g)){
          const address=match[1],alias=host.alias(address);
          if(match.index<p.column&&p.column<=match.index+match[0].length&&alias!==address)
            return {uri:uri(alias),range:{startLineNumber:1,endLineNumber:1,startColumn:1,endColumn:1}};
        }
        return targets(await query(m,'definition',token,{ position: position(p) }), false, token);
      },
    }), languages.registerReferenceProvider(id, {
      async provideReferences(m,p,c,token) {
        return targets(await query(m,'references',token,{ position: position(p), includeDeclaration: c.includeDeclaration }), true, token);
      },
    }), languages.registerRenameProvider(id, {
      async resolveRenameLocation(m,p,token) {
        const loc = await query(m,'prepareRename',token,{ position: position(p) });
        return loc ? { text: loc.placeholder, range: selection(loc.range) } : undefined;
      },
      async provideRenameEdits(m,p,newName,token) {
        const plan = await query(m,'rename',token,{ position: position(p), newName });
        if (!plan) return { edits: [], rejectReason: t('documents.rejected') };
        const result = await host.apply(relative(m.uri)!, plan, true);
        return result ?? { edits: [], rejectReason: t('documents.notApplied') };
      },
    }), languages.registerCodeActionProvider(id, {
      async provideCodeActions(m,r,ctx,token) {
        if (!ctx.markers.length && ctx.trigger === languages.CodeActionTriggerType.Auto) return;
        const actions = await query(m,'codeAction',token,{ range: range(r) });
        return { actions: actions?.map(a => ({ title: a.title, kind: a.kind, isPreferred: a.isPreferred,
          command: { id: command, title: a.title, arguments: [relative(m.uri), a.edit] } })) ?? [], dispose() {} };
      },
    }, { providedCodeActionKinds: ['quickfix'] }));
    if (id !== 'json') providers.push(languages.registerDocumentFormattingEditProvider(id, {
      async provideDocumentFormattingEdits(m,options,token) {
        return (await query(m,'formatting',token,options))?.map(edit);
      },
    }));
  }
  async function apiSymbol(model:Model,at:{lineNumber:number;column:number}){
    const path=relative(model.uri);
    if(!path||disposed)return;
    const result=await send({type:'query',method:'hover',id:++next,path,version:model.getVersionId(),position:position(at)}) as QueryResults['hover'];
    if(result?.apiMember)return result.apiMember;
    const text=result?.contents;
    if(text&&typeof text==='object'&&'value' in text)
      return /\((?:method|property|enum member)\) (?:readonly )?(\w+\.\w+)/.exec(text.value)?.[1];
  }
  return { relative, uri, declaration, cleanup, apiSymbol, dispose() {
    disposed = true;
    for (const id of active) void send({ type: 'cancel', id }).catch(() => {});
    providers.forEach(d => d.dispose());
    cleanup();
  } };
}
