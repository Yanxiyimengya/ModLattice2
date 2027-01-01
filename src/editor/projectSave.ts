import { computed, ref, shallowReactive, shallowRef, watchEffect } from 'vue';
import { diagnostic, EditorError, msg, type Message, type Text } from '../../electron/i18n';
import type { Document, useDocuments } from './documents';
import type { Catalog } from '../../electron/platforms/bedrock/bedrock';
import { texts } from '../../electron/platforms/bedrock/languages';

// Inspector names and component order commit immediately. Keep their original
// baselines and payloads available if an automatic write needs a retry.
export function useInspectorWrites(notify: (message: Text) => void) {
  type Entry = { path: string; write: () => Promise<void>; issue?: Text; discard?: () => void };
  const pending = shallowReactive(new Map<string, Entry>());
  let tail = Promise.resolve();
  let version = 0;
  function enqueue(key: string, entry: Entry) {
    pending.set(key, entry);
    tail = tail.then(async () => {
      if (pending.get(key) !== entry) return;
      try {
        await entry.write();
        if (pending.get(key) === entry) pending.delete(key);
      } catch (error) {
        entry.issue = diagnostic(error);
        notify(msg('errors.file', { path: entry.path, reason: entry.issue }));
      }
    });
  }
  function schedule(key: string, entry: Entry) {
    version++;
    enqueue(key, entry);
  }
  async function flush(retry: boolean) {
    if (retry) for (const [key, entry] of pending) {
      if (!entry.issue) continue;
      entry.issue = undefined;
      enqueue(key, entry);
    }
    await tail;
    return [...pending.values()].map(e => msg('errors.file', { path: e.path, reason: e.issue || msg('workbench.busy') }));
  }
  function discardFailed() {
    for (const [key, entry] of pending) if (entry.issue) {
      entry.discard?.();
      pending.delete(key);
    }
  }
  return { schedule, flush, discardFailed, pending, get version() { return version; } };
}

type Host = {
  writes: ReturnType<typeof useInspectorWrites>;
  binding?:()=>Promise<void>|undefined;
  settings: () => { dirty: boolean; saveActive: () => Promise<Text | undefined> } | undefined;
  table: () => { dirty: boolean; prefix: string; save: () => Promise<Text | undefined> } | undefined;
  busy: () => boolean;
  index: (saved: string[]) => Promise<void>;
  catalog: () => Catalog;
  log: (message: Text, level?: 'info' | 'error') => void;
};

export function useProjectSave(docs: ReturnType<typeof useDocuments>, host: Host) {
  const saving = ref(false);
  type Problem = { message: Text; draft?: { doc: Document; path: string; hash: string } };
  const problems = shallowRef<Problem[]>([]);
  // Retire only the warning attached to a successful, still-current write.
  // Undo and redo can share a turn. Once resolved, the warning stays retired.
  watchEffect(() => {
    const remaining = problems.value.filter(({draft}) => {
      if (!draft) return true;
      const { doc, path, hash } = draft;
      return doc.path !== path || doc.disk.hash !== hash || doc.external || doc.saving || doc.dirty;
    });
    if (remaining.length !== problems.value.length) problems.value = remaining;
  }, { flush: 'sync' });
  const dirty = computed(() => !!(docs.files.some(doc => doc.dirty) || host.writes.pending.size ||
    host.settings()?.dirty || host.table()?.dirty));
  let pending: ReturnType<typeof persist> | undefined;

  function save() {
    docs.commitInspector();
    if (pending) return pending;
    saving.value = true;
    const active=host.binding?.();
    pending = (active?active.then(persist):persist()).then(result=>{
      problems.value=[]; return result;
    }).catch(error=>{
      if(!(error instanceof EditorError && error.detail.key==='documents.partial'))problems.value=[{message:diagnostic(error)}];
      throw error;
    }).finally(() => { pending = undefined; saving.value = false; });
    return pending;
  }

  async function persist() {
    const version = host.writes.version;
    const errors: Message[] = [];
    const written = new Map<Document, string>();
    const inputs = new Map(docs.files.filter(doc => !doc.readOnly).map(doc => [doc, doc.disk.hash]));
    const drafts = [...inputs.keys()].filter(doc => doc.dirty || doc.saving);
    const settings = host.settings(), table = host.table();
    const config = [
      ...(settings?.dirty ? [{ path: 'lattice/project.json', write: settings.saveActive }] : []),
      ...(table?.dirty ? [{ path: table.prefix, write: table.save }] : []),
    ];
    const saved: string[] = [];
    const inspector = [...host.writes.pending.values()];
    if (host.busy()) throw new EditorError(msg('workbench.busy'));
    // No await before every model has captured its bytes and undo boundary.
    // No compensation across independent resources, even on partial failure.
    const metadata = config.map(async ({ path, write }) => {
      const issue = await write().catch(diagnostic);
      if (issue) errors.push(typeof issue !== 'string' && issue.key === 'errors.file' ? issue : msg('errors.file', { path, reason: issue }));
      else { saved.push(path); host.log(msg('workbench.saved', { path })); }
    });
    const bp=host.catalog().roots.bp;
    const manifest=drafts.find(doc=>doc.path===bp+'manifest.json');
    const scripts=bp===undefined||host.catalog().roots.world?[]:drafts.filter(doc=>doc.path.startsWith(bp+'scripts/')&&/\.[jt]s$/i.test(doc.path));
    const grouped=manifest&&scripts.length?[manifest,...scripts]:[];
    const blocked=grouped.length&&!docs.persistScripts(grouped);
    const results = drafts.map(async doc => {
      const revision = doc.revision;
      return { doc, revision, result:blocked&&grouped.includes(doc)?{issue:msg(doc.external?'documents.changed':'workbench.busy'),hash:undefined}:await docs.persist(doc) };
    });
    const writes = host.writes.flush(true);
    const receipts = await Promise.all(results);
    // Monaco's multi-file rename can put the declaration ahead of its
    // consumers in tab order. Retry only the original, still-current draft
    // after its consumers saved. The workspace rechecks every reference.
    const progress = receipts.some(row=>row.result.hash);
    for (const row of receipts) {
      const {doc,revision} = row;
      let {result} = row;
      if (progress && !grouped.includes(doc) && typeof result.issue==='object' && result.issue?.key==='errors.reference' &&
          doc.revision===revision && doc.dirty && !doc.external && !doc.saving)
        result = await docs.persist(doc);
      if (result.hash) {
        saved.push(doc.path);
        inputs.set(doc, result.hash);
        if (!result.issue) written.set(doc, result.hash);
      }
      if (result.issue) errors.push(msg('errors.file', { path: doc.path, reason: result.issue }));
    }
    await Promise.all(metadata);
    errors.push(...await writes);
    for (const entry of inspector) if (!entry.issue && version === host.writes.version) {
      saved.push(entry.path);
      host.log(msg('workbench.saved', { path: entry.path }));
    }
    let indexError: Message | undefined;
    try { await host.index(saved); }
    catch (error) { indexError = msg('documents.index', { reason: diagnostic(error) }); }
    const verify = (running = false) => {
      const issues: Problem[] = errors.map(message => ({ message }));
      for (const doc of new Set([...inputs.keys(), ...docs.files])) {
        if (doc.readOnly || errors.some(e => e.params?.path === doc.path)) continue;
        const changed = running && inputs.has(doc) && inputs.get(doc) !== doc.disk.hash;
        if (!doc.dirty && !doc.saving && !doc.external && !changed) continue;
        const hash = written.get(doc);
        const draft = hash && doc.dirty && !doc.saving && !doc.external && !changed && doc.disk.hash === hash
          ? { doc, path: doc.path, hash } : undefined;
        const reason = msg(doc.external || changed ? 'documents.changed' : 'documents.newer');
        issues.push({ message: msg('errors.file', { path: doc.path, reason }), draft });
      }
      if (!issues.length && (dirty.value || host.busy() || version !== host.writes.version))
        issues.push({ message: msg('documents.newer') });
      for (const issue of issues) host.log(issue.message, 'error');
      if (indexError) host.log(indexError, 'error');
      if (issues.length) problems.value = indexError ? [...issues, { message: indexError }] : issues;
      if (issues.length) throw new EditorError(msg('documents.partial', {
        saved: saved.length, pending: issues.length, detail: issues[0].message,
      }));
      if (indexError) throw new EditorError(indexError);
    };
    verify();
    return { runInputs() {
      verify(true);
      // Include indexed resources that have no open tab. A failed native read
      // can be reported inside a catalog even when the IPC call succeeded.
      const { objects, roots, languages, behaviorLanguages } = host.catalog();
      const hashes = new Map([...inputs].filter(([doc])=>!doc.biome).map(([doc, hash]) => [doc.path, hash]));
      function pin(path: string, hash: string) {
        if (hashes.has(path) && hashes.get(path) !== hash)
          throw new EditorError(msg('errors.file', { path, reason: msg('documents.changed') }));
        hashes.set(path, hash);
      }
      for (const entry of objects) {
        if (entry.hash) pin(entry.path, entry.hash);
        else if (entry.issue && entry.path.endsWith('.json'))
          throw new EditorError(msg('errors.file', { path: entry.path, reason: entry.issue }));
      }
      if (languages.error) throw new EditorError(msg('errors.file', { path: texts(roots), reason: languages.error }));
      for (const [key, hash] of Object.entries(languages.hashes)) if (hash)
        pin(texts(roots) + (key === 'languages.json' ? key : key + '.lang'), hash);
      if (behaviorLanguages) {
        const prefix=texts({bp:roots.bp});
        if (behaviorLanguages.error) throw new EditorError(msg('errors.file',{path:prefix,reason:behaviorLanguages.error}));
        for (const [key,hash] of Object.entries(behaviorLanguages.hashes)) if (hash)
          pin(prefix+(key==='languages.json'?key:key+'.lang'),hash);
      }
      return Array.from(hashes, ([path, hash]) => ({ path, hash }));
    } };
  }
  const feedback = computed(() => problems.value.length ? problems.value.map(p => p.message) : [...docs.saveIssues.values()]);
  return { save, dirty, saving, problems:feedback };
}

