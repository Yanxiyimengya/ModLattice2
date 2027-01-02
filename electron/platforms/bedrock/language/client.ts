import { fork, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lstat } from 'node:fs/promises';
import { CancellationTokenSource, createMessageConnection, IPCMessageReader, IPCMessageWriter,
  type MessageConnection } from 'vscode-jsonrpc/node';
import { nativePart } from '../../../files';
import { sourceRoot } from '../../../hosts/application/writes';
import { read, record } from '../../../serialization/values';
import type { ProjectSession } from '../../../api';
import { supported } from './patterns';
import type { Diagnostic, Message, Publication, Query } from '../../../language/protocol';

const calls: Record<Query, string> = {
  completion: 'textDocument/completion', resolve: 'completionItem/resolve', hover: 'textDocument/hover',
  definition: 'textDocument/definition', signatureHelp: 'textDocument/signatureHelp',
  references: 'textDocument/references', prepareRename: 'textDocument/prepareRename', rename: 'textDocument/rename',
  codeAction: 'textDocument/codeAction', formatting: 'textDocument/formatting', declaration: 'modlattice/declaration',
};
export class LanguageClient {
  private rpc?: MessageConnection;
  private process?: ChildProcess;
  private initialized?: Promise<void>;
  private failures = 0;
  private pending = new Map<number, CancellationTokenSource>();
  private disposed = false;
  private icons: Record<string,string> = {};
  private sentScopes='';
  setScopes(scopes:Map<string,string>){
    if(!this.rpc)return;
    const rows=[...scopes],key=JSON.stringify(rows);
    if(this.sentScopes===key)return;
    this.sentScopes=key;
    void this.rpc.sendNotification('modlattice/scriptScopes',{rows}).catch(()=>{});
  }
  setDraftIcons(items: Record<string,string>, terrain: Record<string,string>={}) {
    // A terrain key and an item icon may have the same spelling.
    const icons = Object.fromEntries([
      ...Object.entries(items).map(([key,file])=>['item icon:'+key,file]),
      ...Object.entries(terrain).map(([key,file])=>['terrain texture:'+key,file]),
    ]);
    if (JSON.stringify(icons) === JSON.stringify(this.icons)) return;
    this.icons = icons;
    void this.rpc?.sendNotification('modlattice/draftIcons', { icons }).catch(() => {});
  }
  private readonly root: string;
  private readonly view: string;
  constructor(readonly session: ProjectSession, private publish: (event: Publication) => void,
    private scopeProvider:()=>Map<string,string>=()=>new Map()) {
    this.view = session.project.path;
    // Monaco and all LSP identifiers share the user-visible root. Only the
    // private reader uses a mounted projection, never the client-supplied URI.
    this.root = sourceRoot(this.view);
  }
  get pid() { return this.process?.pid; }
  metrics() { return this.rpc?.sendRequest('modlattice/metrics'); }
  private uri(relative: string) {
    if (!relative || !relative.split('/').every(nativePart)) throw Error('Invalid document path');
    return pathToFileURL(path.join(this.root, relative)).href;
  }
  private start() {
    if (this.initialized) return this.initialized;
    if (this.disposed) throw Error('Closed project');
    const session = this.session.id;
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
    delete (env as NodeJS.ProcessEnv).NODE_OPTIONS;
    delete (env as NodeJS.ProcessEnv).NODE_PATH;
    const child = this.process = fork(path.join(__dirname, 'server.js'), ['--node-ipc'], {
      cwd: __dirname, env, execArgv: [], silent: true, windowsHide: true,
    });
    child.stdout?.resume();
    child.stderr?.on('data', data => {
      if (this.process === child) this.publish({ session, type: 'warning', detail: String(data).slice(0, 500) });
    });
    const rpc = this.rpc = createMessageConnection(new IPCMessageReader(child), new IPCMessageWriter(child));
    const active = () => !this.disposed && this.rpc === rpc;
    const stop = () => {
      if (!active()) return;
      this.rpc = this.process = this.initialized = undefined;
      this.cancelAll();
      rpc.dispose();
      if (!child.killed && child.exitCode === null) child.kill();
      this.publish({ session, type: ++this.failures <= 3 ? 'restart' : 'failed' });
    };
    child.once('exit', stop);
    child.once('error', stop);
    rpc.onClose(stop);
    rpc.onNotification('window/logMessage', (p: { message: string }) => {
      if (active()) this.publish({ session, type: 'warning', detail: p.message });
    });
    rpc.onNotification('modlattice/ready', (metrics: { files: number; elapsed: number; rss: number }) => {
      if (active()) this.publish({ session, type: 'ready', ...metrics });
    });
    rpc.onNotification('textDocument/publishDiagnostics',
      (p: { uri: string; version?: number; diagnostics: Diagnostic[] }) => {
        if (!active()) return;
        const name = path.relative(this.root, fileURLToPath(p.uri)).split(path.sep).join('/');
        if (name.split('/').every(nativePart)) this.publish({ session, type: 'diagnostics', path: name,
          diagnostics: p.diagnostics, version: p.version });
      });
    rpc.listen();
    const scopes=[...this.scopeProvider()];
    this.sentScopes=JSON.stringify(scopes);
    const uri = pathToFileURL(this.root).href;
    return this.initialized = rpc.sendRequest('initialize', {
      processId: process.pid, rootUri: uri, workspaceFolders: [{ uri, name: path.basename(this.root) }],
      capabilities: { workspace: { workspaceFolders: true }, textDocument: { publishDiagnostics: { versionSupport: true } } },
      initializationOptions: { generatedPacks:this.session.project.generatedPacks, target: this.session.project.version, viewUri: pathToFileURL(this.view).href, scopes },
    }).then(async () => {
      await rpc.sendNotification('initialized', {});
      await rpc.sendNotification('modlattice/draftIcons', { icons:this.icons });
    }).catch(error => { stop(); throw error; });
  }
  async watched(paths: string[], renamed = false) {
    const rpc = this.rpc;
    if (!rpc) return;
    await this.initialized;
    if (this.rpc !== rpc) return;
    const changes = await Promise.all(paths.map(async p => ({
      uri: this.uri(p), type: await lstat(path.join(this.view, p)).then(() => renamed ? 1 : 2, () => 3),
    })));
    if (this.rpc !== rpc) return;
    await rpc.sendNotification('workspace/didChangeWatchedFiles', { changes });
  }
  async send(m: Message) {
    if (m.type === 'cancel') { this.pending.get(m.id)?.cancel(); return; }
    const token = m.type === 'query' ? new CancellationTokenSource() : undefined;
    if (m.type === 'query') this.pending.set(m.id, token!);
    try {
      await this.start();
      const rpc = this.rpc;
      if (!rpc || this.disposed || token?.token.isCancellationRequested || m.type === 'start') return;
      if (m.type === 'refresh') this.setScopes(this.scopeProvider());
      if (m.type === 'refresh') return rpc.sendNotification('workspace/didChangeConfiguration', {
        settings: { target: this.session.project.version },
      });
      if (!('path' in m)) return;
      if (m.type === 'query' && m.method === 'declaration') {
        if (!m.path.startsWith('ml-types:')) return;
        return await rpc.sendRequest(calls.declaration, m.path, token!.token);
      }
      if (!supported.test(m.path)) return;
      const uri = this.uri(m.path);
      if (m.type === 'close') return rpc.sendNotification('textDocument/didClose', { textDocument: { uri } });
      const textDocument = { uri, version: m.version };
      if (m.type === 'open') return rpc.sendNotification('textDocument/didOpen', {
        textDocument: { ...textDocument, languageId: m.language, text: m.text },
      });
      if (m.type === 'change') return rpc.sendNotification('textDocument/didChange', {
        textDocument, contentChanges: m.changes,
      });
      if (!Object.hasOwn(calls, m.method)) return;
      if (m.method === 'resolve') {
        const original = read(m.item, 'data', 'doc', 'uri');
        if (typeof original !== 'string' || read(m.item, 'data', 'doc', 'version') !== m.version) return;
        try {
          const claimed = new URL(original);
          if (claimed.hash || claimed.search || path.relative(fileURLToPath(uri), fileURLToPath(claimed))) return;
        } catch { return; }
      }
      const params = m.method === 'resolve' ? {
        ...m.item, data: { ...record(m.item?.data), doc: textDocument },
      } : {
        textDocument, position: m.position, range: m.range, newName: m.newName,
        context: { includeDeclaration: m.includeDeclaration, diagnostics: [] },
        options: { tabSize: m.tabSize, insertSpaces: m.insertSpaces },
      };
      const result = await rpc.sendRequest(calls[m.method], params, token!.token);
      if (this.rpc === rpc && !token?.token.isCancellationRequested) return result;
    } catch (error) {
      if (!this.disposed && !token?.token.isCancellationRequested) throw error;
    } finally {
      if (m.type === 'query') this.pending.delete(m.id);
      token?.dispose();
    }
  }
  private cancelAll() {
    for (const token of this.pending.values()) token.cancel();
    this.pending.clear();
  }
  dispose() {
    this.disposed = true;
    this.cancelAll();
    const child = this.process, rpc = this.rpc;
    this.rpc = this.process = this.initialized = undefined;
    if (!child || !rpc) return;
    const timer = setTimeout(() => child.kill(), 1500);
    timer.unref();
    child.once('exit', () => { clearTimeout(timer); rpc.dispose(); });
    void rpc.sendRequest('shutdown').then(() => rpc.sendNotification('exit')).catch(() => child.kill());
  }
}
