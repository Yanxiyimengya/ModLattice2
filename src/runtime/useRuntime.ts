import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { diagnostic, failure, msg, t, type Text } from '../../electron/i18n';
import type { useProjectSave } from '../editor/projectSave';
import type { LogRecord, Request, RunState, Snapshot, SourceLink, Target, TargetId } from '../../electron/runtime/protocol';
import { sessionLog, type LogEntry, type useOutput } from '../editor/consoleMessages';
import type { useDocuments } from '../editor/documents';
import { targetLabel } from './targets';
import type RunTarget from './RunTarget.vue';

export function useRuntime(session: string, docs: ReturnType<typeof useDocuments>, output: ReturnType<typeof useOutput>,
  host: { save: ReturnType<typeof useProjectSave>['save']; show: () => void; notify: (value: Text) => void;
    runProfile: () => import('../../electron/api').ProjectBuild['runtime'];
    asset: (path: string) => Promise<void>; refresh: () => void; enabled: () => boolean }) {
  const target = ref<InstanceType<typeof RunTarget>>();
  const busy = ref(false);
  const saving = ref(false);
  const state = shallowRef<RunState>();
  const build = shallowRef<RunState>();
  const history = shallowRef<RunState[]>([]);
  const selected = ref<TargetId>();
  const targets = shallowRef<Target[]>([]);
  const current = computed(() => targets.value.find(t => t.id === selected.value));
  const status = computed(() => {
    const run = build.value ?? state.value;
    if (run?.stopping) return t('runtime.stopping');
    if (saving.value) return t('runtime.working');
    switch (run?.phase) {
      case 'checking': return t('runtime.checking');
      case 'building': return t('runtime.building');
      case 'deploying': return t('runtime.deploying');
      case 'launching': return t('runtime.requesting');
    }
    switch (run?.log) {
      case 'failed': return t('runtime.logFailed');
      case 'disabled': return t('runtime.disabled');
      case 'missing': return t('runtime.missingLog');
      case 'empty': return t('runtime.empty');
      case 'pending': return t('runtime.pendingLog');
      case 'waiting': return t('runtime.waiting');
      case 'reading': return t('runtime.reading');
      case 'stopped': return t(run.probe && !run.probe.records ? 'runtime.logUnverified' : 'runtime.stopped');
      default: return '';
    }
  });
  const controls = computed(() => {
    const active = state.value;
    const caps = current.value?.capabilities;
    return {
      busy: busy.value || !!active?.stopping, label: busy.value || active?.stopping ? status.value : '',
      active: !!(active?.monitoring || active?.canExit),
      stopLabel: t(active?.canExit && active.stopPolicy !== 'listen' ? 'commands.stopGame' : 'runtime.listenOnly'),
      cancellable: saving.value || !!build.value?.cancellable || !!active?.cancellable,
      cancelLabel: t(saving.value ? 'runtime.cancel' : active?.phase === 'deploying' ? 'runtime.cancelDeploy' : 'runtime.cancelBuild'),
      title: current.value ? targetLabel(current.value, true) : t(selected.value ? 'runtime.missingLabel' : 'runtime.select'),
      description: current.value ? targetLabel(current.value) : t('runtime.selection'),
      targets: targets.value.map(item => ({ id: item.id,
        label:targetLabel(item,targets.value.filter(t=>targetLabel(t,true)===targetLabel(item,true)).length===1),
        selected: item.id === selected.value })),
      run: caps?.launch !== 'none', deploy: caps?.deploy ?? true, latest: !!caps?.latest,
      canExit: !!active?.canExit, copy: caps?.copy ?? [],
    };
  });
  const invoke = (request: Request) => window.desktop.runtime(session, request);
  let disposed = false, revision = 0;
  let discovery: Promise<Snapshot> | undefined;
  function inspect() {
    if (discovery) return discovery;
    const token = ++revision;
    const pending = invoke({ type: 'inspect' }).then(snapshot => {
      if (!disposed && token === revision && snapshot.targets) {
        targets.value = snapshot.targets;
        selected.value = snapshot.selected;
      }
      return snapshot;
    }).finally(() => { if (discovery === pending) discovery = undefined; });
    discovery = pending;
    return pending;
  }
  async function refreshTargets() {
    if (!host.enabled()) return;
    const token = ++revision;
    if (discovery) await discovery.catch(()=>{});
    if (disposed || token !== revision) return;
    try { await inspect(); }
    catch (error) { if (!disposed) host.notify(diagnostic(error)); }
  }
  onMounted(() => {
    if (host.enabled()) void inspect().catch(error => { if (!disposed) host.notify(diagnostic(error)); });
  });

  async function jump(link: SourceLink) {
    if (/\.(png|tga|ogg|wav)$/i.test(link.path)) return host.asset(link.path);
    await docs.navigate(link.path);
    const doc = docs.current.value;
    if (!doc?.model || doc.path !== link.path || !link.line || disposed) return;
    if (doc.dirty || doc.external || doc.disk.hash !== link.hash) return host.notify(msg('runtime.stale'));
    const line = link.line;
    const column = link.column ?? 1;
    if (line > doc.model.getLineCount() || column > doc.model.getLineMaxColumn(line)) return;
    await docs.navigate(link.path, { startLineNumber: line, startColumn: column, endLineNumber: line,
      endColumn: link.column ? column : doc.model.getLineMaxColumn(line) });
  }
  function push(run: RunState, line: LogRecord) {
    const stream = line.origin === 'game';
    const link = line.link;
    const row: Omit<LogEntry, 'id'> = {
      message: line.message, level: line.level === 'verbose' ? 'info' : line.level, source: line.source, path: link?.path,
      game: { run: run.id, target: run.target, stream, file: stream ? line.file : undefined,
        verbose: line.level === 'verbose', severity: stream ? line.severity : undefined },
    };
    if (link) {
      const label = link.evidence === 'component' ? 'runtime.component' : link.evidence === 'identifier'
        ? 'runtime.identifier' : link.evidence === 'frame' ? 'runtime.frame' : 'runtime.file';
      row.location = link.line ? String(link.line) + (link.column ? ':' + link.column : '') : undefined;
      row.action = { primary: true, icon: 'arrowUpRight', label: msg('workbench.goTo'),
        get tooltip() { return t(label) + ' / ' + link.path + (row.location ? ' / ' + row.location : ''); },
        run: () => { void jump(link).catch(e => host.notify(diagnostic(e))); } };
    }
    output.append(row, line);
  }
  let lastFailure: string | undefined;
  const off = window.desktop.onRuntime(event => {
    if (disposed || event.session !== session) return;
    const next = event.state;
    if (next.phase === 'failed') lastFailure = next.id;
    if (event.alongside) {
      build.value = next.cancellable ? next : undefined;
    } else {
      if (state.value?.id !== next.id) output.beginRun();
      state.value = next;
    }
    if (event.lines?.length && history.value[0]?.id !== next.id && !history.value.some(run => run.id === next.id))
      history.value = [next, ...history.value];
    for (const line of event.lines ?? []) push(next, line);
  });
  onBeforeUnmount(() => { disposed = true; off(); });

  function clearLogs() {
    output.clearLogs();
    history.value = [];
  }
  async function saveLog(id: string) {
    const run = history.value.find(item => item.id === id);
    if (!run) return;
    const contents = sessionLog(output.rows.value, run);
    if (!contents.lines.length) return;
    try { await window.desktop.saveRuntimeLog(session, contents); }
    catch (error) { host.notify(diagnostic(error)); }
  }
  function configured(id: TargetId, action = '', discovered = targets.value) {
    revision++;
    // Prevent a pre-save inspection from being reused by a reopened dialog.
    discovery = undefined;
    selected.value = id;
    targets.value = discovered.map(item => item.id === id ? { ...item, configured: true, changedVersion: undefined } : item);
    state.value = undefined;
    output.beginRun();
    host.refresh();
    if (action) void command(action);
  }
  async function command(id: string) {
    if (id === 'cancelRun') {
      if (saving.value) saving.value = false;
      else if (controls.value.cancellable) {
        try { await invoke({ type: 'cancel', run: (build.value ?? state.value)!.id }); }
        catch (error) { host.notify(diagnostic(error)); }
      }
      return;
    }
    if (busy.value || disposed) return;
    busy.value = true;
    const previousFailure = lastFailure;
    try {
      if (id === 'gameSettings') return await target.value?.show();
      if (id.startsWith('runtime-target:')) {
        const item = targets.value.find(t => t.id === id.slice('runtime-target:'.length));
        if (!item) return;
        if (item.issue || !item.configured) return await target.value?.show('', item.id);
        if (selected.value !== item.id) {
          await invoke({ type: 'select', target: item.id });
          configured(item.id);
        }
        return;
      }
      if (id.startsWith('runtime-copy:')) {
        const command = controls.value.copy[Number(id.slice('runtime-copy:'.length))]?.value;
        if (!command) return;
        await navigator.clipboard.writeText(command);
        host.notify(msg('runtime.reloadHint', { command }));
        return;
      }
      if (id === 'stopGame' || id === 'exitGame') {
        if (state.value) await invoke({ type: id === 'stopGame' ? 'stop' : 'exit', run: state.value.id });
        return;
      }
      if (id === 'gameLog') {
        if (!selected.value) return await target.value?.show();
        await invoke({ type: 'latest', target: selected.value });
        return;
      }
      if (id !== 'buildGame' && id !== 'runGame' && id !== 'deployGame') return;
      saving.value = true;
      // A shortcut can arrive before the first menu refresh has painted.
      const expected = host.runProfile() ?? (await window.desktop.projectBuild(session,{type:'list'})).runtime;
      if (disposed || !saving.value) return;
      const snapshot = await host.save();
      if (disposed) return;
      if (discovery) await discovery;
      const { selected: destination } = await invoke({ type: 'current' });
      const { runtime, revision } = await window.desktop.projectBuild(session,{type:'list'});
      if (expected && (runtime?.generation !== expected.generation || runtime.profile !== expected.profile))
        throw failure('project.runtimeStale');
      const context = runtime && {profile:runtime.profile, generation:runtime.generation, revision};
      if (disposed) return;
      if (!saving.value) {
        output.log(msg('runtime.cancelled'));
        return host.notify(msg('runtime.cancelled'));
      }
      saving.value = false;
      if (!destination || destination !== selected.value || !current.value?.configured || current.value.issue)
        return await target.value?.show(id);
      host.show();
      // No await between verifying drafts and entering the workspace queue.
      const { state: result } = await invoke({ type: id === 'buildGame' ? 'build' : id === 'runGame' ? 'run' : 'deploy',
        target: destination, context, inputs: snapshot.runInputs() });
      if (!result || disposed) return;
      if (result.issue) host.notify(result.issue);
    } catch (error) {
      if (disposed) return;
      const reason = diagnostic(error);
      const problem = msg('runtime.error', { reason });
      host.show();
      if (previousFailure === lastFailure) output.log(problem, 'error');
      host.notify(problem);
      if (typeof reason === 'object' && ['runtime.missingTarget', 'runtime.version', 'runtime.versionChanged'].includes(reason.key))
        void inspect().catch(() => {});
    } finally { busy.value = saving.value = false; }
  }
  return { busy, controls, target, state, status, command, configured, inspect, refreshTargets, selected, history, clearLogs, saveLog };
}
