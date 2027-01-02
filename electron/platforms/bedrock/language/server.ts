// Private node-ipc endpoint. Its sole filesystem authority is the native project reader.
import { createConnection, ProposedFeatures, TextDocumentSyncKind, type CancellationToken,
  type InitializeResult, type TextDocumentIdentifier } from 'vscode-languageserver/node';
import { LanguageProject, toFile, toUri } from './project';
import type { Target } from './scripts';

const connection = createConnection(ProposedFeatures.all);
let project: LanguageProject;
let queue = Promise.resolve();
let epoch = 0;
function warn(detail: string) { void connection.console.warn(detail); }
function enqueue(task: () => Promise<void>) {
  epoch++;
  queue = queue.then(task).catch(e => { warn(String(e)); });
}
connection.onInitialize(params => {
  const root = toFile(params.workspaceFolders?.[0].uri ?? params.rootUri!);
  const view = params.initializationOptions?.viewUri;
  project = new LanguageProject(root, { target: params.initializationOptions?.target ?? '' },
    (uri, diagnostics, version) => void connection.sendDiagnostics({ uri, diagnostics, version }), warn,
    typeof view === 'string' ? toFile(view) : root,params.initializationOptions?.generatedPacks===true);
  project.setScopes(params.initializationOptions?.scopes??[]);
  const result: InitializeResult = { capabilities: {
    textDocumentSync: { openClose: true, change: TextDocumentSyncKind.Incremental },
    completionProvider: { resolveProvider: true, triggerCharacters: ['.', '"', ':', '/', '@'] },
    signatureHelpProvider: { triggerCharacters: ['(', ',', ' '] }, hoverProvider: true,
    definitionProvider: true, referencesProvider: true, renameProvider: { prepareProvider: true },
    codeActionProvider: true, documentFormattingProvider: true,
  } };
  return result;
});
connection.onInitialized(() => enqueue(async () => {
  const start = performance.now();
  await project.scan();
  await connection.sendNotification('modlattice/ready', {
    files: project.count, elapsed: performance.now() - start, rss: process.memoryUsage().rss,
  });
}));
connection.onNotification('modlattice/draftIcons', ({ icons }: { icons: Record<string,string> }) =>
  enqueue(async () => project.setDraftIcons(icons)));
connection.onNotification('modlattice/scriptScopes',({rows}:{rows:[string,string][]})=>
  enqueue(async()=>project.setScopes(rows)));
connection.onDidOpenTextDocument(({ textDocument: d }) => enqueue(() => project.sync(toFile(d.uri), d.version, d.text)));
connection.onDidChangeTextDocument(({ textDocument: d, contentChanges }) =>
  enqueue(() => project.sync(toFile(d.uri), d.version, undefined, contentChanges)));
connection.onDidCloseTextDocument(({ textDocument: d }) => enqueue(() => project.sync(toFile(d.uri))));
connection.onDidChangeWatchedFiles(({ changes }) => enqueue(() => project.watched(changes.map(c => toFile(c.uri)))));
connection.onDidChangeConfiguration(({ settings }) => enqueue(() => project.scan(settings.target)));
connection.onShutdown(() => { epoch++; project?.dispose(); });

async function request<T>(d: TextDocumentIdentifier, token: CancellationToken,
  run: (file: string, doc: NonNullable<ReturnType<LanguageProject['docs']['get']>>) => T | Promise<T>) {
  const generation = epoch;
  await queue;
  if (token.isCancellationRequested || generation !== epoch) return null;
  const file = toFile(d.uri);
  const doc = project.docs.get(file);
  const version = (d as { version?: number }).version;
  if (!doc || (version !== undefined && version !== project.getVersion(file))) return null;
  const result = await run(file, doc);
  return token.isCancellationRequested || generation !== epoch ? null : result;
}
const locations = (rows: Target[]) => rows.flatMap(t => {
  if (t.path.startsWith('/__bedrock__/')) {
    return [{ uri: 'ml-types:' + t.path.replace('/__bedrock__/', '/@minecraft/'), range: t.range }];
  }
  return project.docs.has(t.path) ? [{ uri: toUri(t.path), range: t.range }] : [];
});
connection.onCompletion((p,t) => request(p.textDocument, t, async (f,d) => {
  const scripts = project.scripts(f);
  if (!scripts) return project.bedrock.complete(f,d,p.position);
  return scripts.complete(f,p.position).map(item => ({ ...item, data: { ...item.data, doc: p.textDocument } }));
}));
connection.onCompletionResolve(async (item,t) => {
  if (!item.data?.doc) return item;
  return (await request(item.data.doc, t, f => project.scripts(f)?.resolve(f, item))) ?? item;
});
connection.onHover((p,t) => request(p.textDocument, t, async (f,d) => {
  const scripts = project.scripts(f);
  return scripts ? scripts.hover(f,p.position) : project.bedrock.hover(f,d,p.position);
}));
connection.onSignatureHelp((p,t) => request(p.textDocument, t, (f,d) => {
  const scripts = project.scripts(f);
  return scripts ? scripts.signature(f,p.position) :
    project.bedrock.mct.getSignatureHelp(f,d.getText(),p.position,d.languageId);
}));
connection.onDefinition((p,t) => request(p.textDocument, t, async (f,d) => locations(
  project.scripts(f)?.locations(f,p.position,false) ?? await project.bedrock.locations(f,d,p.position,false))));
connection.onReferences((p,t) => request(p.textDocument, t, async (f,d) => locations(
  project.scripts(f)?.locations(f,p.position,true,p.context.includeDeclaration) ??
    await project.bedrock.locations(f,d,p.position,true,p.context.includeDeclaration))));
connection.onPrepareRename((p,t) => request(p.textDocument, t, (f,d) => {
  const scripts = project.scripts(f);
  return scripts ? scripts.prepare(f,p.position) : project.bedrock.prepare(f,d,p.position);
}));
connection.onRenameRequest((p,t) => request(p.textDocument, t, async (f,d) => {
  const changes = project.scripts(f)?.rename(f,p.position,p.newName) ??
    await project.bedrock.rename(f,d,p.position,p.newName);
  return project.plan(changes);
}));
connection.onCodeAction((p,t) => request(p.textDocument, t, (f,d) => {
  const actions = project.scripts(f)?.fixes(f,p.range) ?? project.bedrock.fixes(f,d,p.range);
  return actions.flatMap(a => {
    const edit = project.plan(a.changes);
    return edit ? [{ title: a.title, kind: 'quickfix', edit }] : [];
  });
}));
connection.onDocumentFormatting((p,t) => request(p.textDocument, t, (f,d) =>
  project.scripts(f)?.format(f,p.options.tabSize,p.options.insertSpaces)
    ?? project.bedrock.mct.getFormattingEdits(f,d.getText(),d.languageId)));
connection.onRequest('modlattice/declaration', async (uri: string) => {
  await queue;
  const url = new URL(uri);
  return project.declaration(url.pathname);
});
connection.onRequest('modlattice/metrics', () => ({ ...process.memoryUsage(), files: project.count }));
connection.listen();
