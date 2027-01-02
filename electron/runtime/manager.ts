import type { ProjectInfo } from '../application/contracts';
import { diagnostic, EditorError, failure, msg, type Text } from '../i18n';
import type { BuildContext, LogSink, Monitor, RuntimeAdapter, RuntimeController, RuntimeSignal } from './adapter';
import { clock, gameRecord, location } from './log';
import { targetId, type RuntimeHost, type RuntimeStore } from './store';
import type { LogRecord, Request, RunState, RuntimeEvent, Snapshot, Target, TargetId } from './protocol';

type Operation = Extract<Request, { type: RunState['action'] }>;
function info({ id, platform, name, version, instance, capabilities }: Target) {
  return { id, platform, name, version, instance, capabilities };
}

export class RuntimeManager<Signal extends RuntimeSignal> {
  private adapters = new Map<string, RuntimeAdapter<Signal>>();
  private approved = new Map<TargetId, Set<string>>();
  private lifetime: RuntimeController<Signal>;
  private session?: string;
  private project?: string;
  private state?: RunState;
  private task?: { controller: RuntimeController<Signal>; state: RunState };
  private monitor?: Monitor;
  private detach?: () => void;
  private exit?: () => Promise<void>;
  private cleanup?: () => Promise<void>;
  private finishing?: Promise<void>;

  constructor(private readonly host: RuntimeHost<Signal>, private publish: (event: RuntimeEvent) => void, adapters: RuntimeAdapter<Signal>[]) {
    this.lifetime = host.controller();
    for (const adapter of adapters) this.register(adapter);
  }
  register(adapter: RuntimeAdapter<Signal>) {
    if (!/^[a-z][a-z0-9.-]*$/.test(adapter.id) || this.adapters.has(adapter.id)) throw failure('runtime.invalidAdapter');
    this.adapters.set(adapter.id, adapter);
  }
  get active() {
    return !!(this.task || this.state?.stopping || this.state?.monitoring || this.state?.canExit);
  }
  approve(target: TargetId, folder: string) {
    const allowed = this.approved.get(target) ?? new Set();
    allowed.add(folder);
    this.approved.set(target, allowed);
  }
  protected read(project: ProjectInfo) {
    return this.host.open(project.path, this.adapters.values());
  }

  private emit(state: RunState, lines?: LogRecord[]) {
    if (this.session && (this.state === state || this.task?.state === state))
      this.publish({ session: this.session, state: { ...state }, alongside: this.state !== state, lines });
  }
  private stopLogs() {
    const monitor = this.monitor;
    this.monitor = undefined;
    if (this.state && this.state.log !== 'off') {
      this.state.monitoring = false;
      this.state.log = 'stopped';
    }
    monitor?.stop();
  }
  private async finish(state: RunState, close: boolean, exited = false) {
    if (state.stopping || state !== this.state) throw failure('workbench.busy');
    state.stopping = true;
    const exit = this.exit, cleanup = this.cleanup;
    this.exit = undefined;
    state.canExit = false;
    this.emit(state);
    const note = (message: Text, level: LogRecord['level'] = 'info') =>
      this.emit(state, [{ origin: 'runtime', source: state.info?.platform ?? 'Runtime', time: clock(), message, level }]);
    try {
      if (close && exit) {
        try { await exit(); exited = true; }
        catch (error) { note(diagnostic(error), 'warning'); }
      } else if (close) note(msg('runtime.unowned'), 'warning');
      if (this.state !== state) return;
      this.detach?.();
      this.detach = undefined;
      if (exited) { state.launch = 'exited'; note(msg('runtime.exited')); }
      else if (state.launch === 'running' || state.launch === 'requested' || state.launch === 'manual') {
        state.launch = 'detached';
        if (!close) note(msg('runtime.detached'));
      }
      await this.monitor?.finish?.(exited);
    } catch (error) {
      const reason = diagnostic(error);
      if (state.probe) state.probe = {...state.probe, error:reason};
      note(msg('runtime.logError', { reason }), 'warning');
    }
    finally {
      if (exited && cleanup) {
        try {
          await cleanup();
          state.deployed = false;
          note(msg('runtime.cleaned'));
        } catch (error) { note(msg('runtime.cleanupFailed',{reason:diagnostic(error)}),'warning'); }
      }
      if (this.state === state) {
        this.cleanup = undefined;
        this.stopLogs();
        state.stopping = false;
        this.emit(state);
      }
    }
  }
  private release() {
    this.cleanup = this.finishing = undefined;
    this.detach?.();
    this.detach = undefined;
    this.stopLogs();
    this.state = undefined;
    this.exit = undefined;
  }
  dispose() {
    this.lifetime.abort(failure('errors.closed'));
    this.lifetime = this.host.controller();
    this.task?.controller.abort(failure('errors.closed'));
    this.task = undefined;
    this.release();
    this.approved.clear();
    this.project = this.session = undefined;
  }

  private async discover(adapter: RuntimeAdapter<Signal>, project: ProjectInfo, signal: Signal, store: RuntimeStore) {
    const installs = await adapter.discover(project, signal, key=>store.data.versions[targetId(adapter.id,key)]);
    signal.throwIfAborted();
    const keys = new Set<string>();
    return installs.map(installation => {
      const key = installation.key;
      if (!key || keys.has(key)) throw failure('runtime.invalidAdapter');
      keys.add(key);
      const id = targetId(adapter.id, key);
      const saved = store.data.profiles[id];
      const target: Target = { ...installation.describe(saved), id, platform: adapter.name };
      const pinned = store.data.versions[id];
      if (pinned && pinned !== target.version) {
        target.configured = false;
        target.changedVersion = pinned;
      }
      return { installation, target, saved, scope: targetId(adapter.id, installation.scope ?? key) };
    });
  }
  private async resolve(id: TargetId, project: ProjectInfo, signal: Signal, store: RuntimeStore) {
    const adapter = typeof id === 'string' && this.adapters.get(id.split(':', 1)[0]);
    const found = adapter && (await this.discover(adapter, project, signal, store)).find(row => row.target.id === id);
    if (!found) throw failure('runtime.missingTarget');
    return found;
  }
  async handle(session: string, project: ProjectInfo, request: Request): Promise<Snapshot> {
    if (this.session !== undefined && (session !== this.session || project.path !== this.project)) throw failure('errors.closed');
    this.session = session;
    this.project = project.path;
    const { signal } = this.lifetime;
    if (request.type === 'cancel' || request.type === 'stop' || request.type === 'stopLogs' || request.type === 'exit') {
      const state = request.type === 'cancel' ? this.task?.state ?? this.state : this.state;
      if (!state || state.id !== request.run) throw failure('errors.closed');
      if (request.type === 'cancel') {
        if (!state.cancellable || !this.task) throw failure('runtime.cannotCancel');
        state.cancellable = false;
        this.task.controller.abort(failure('runtime.cancelled'));
      } else if (request.type === 'stop') {
        if ((!state.monitoring && !state.canExit) || this.task) throw failure('runtime.unsupportedAction');
        await this.finish(state, state.action === 'run' && state.stopPolicy !== 'listen' && state.launch !== 'failed');
        signal.throwIfAborted();
      } else if (request.type === 'stopLogs') {
        if (!state.monitoring) throw failure('runtime.unsupportedAction');
        this.stopLogs();
      } else {
        if (!state.canExit || !this.exit) throw failure('runtime.unsupportedAction');
        state.canExit = false;
        try {
          await this.exit();
          if (this.state === state && state.launch === 'running' && !state.stopping)
            this.finishing = this.finish(state, false, true);
          await this.finishing;
        }
        catch (error) {
          state.canExit = state.launch === 'running';
          this.emit(state);
          throw error;
        }
        signal.throwIfAborted();
      }
      this.emit(state);
      return { selected: state.target, state: { ...state } };
    }
    const store = await this.read(project);
    // Startup discovery may outlive a closed project. It has no side effects
    // or result for the next session. Commands still reject stale ownership.
    if (request.type === 'inspect' && signal.aborted) return {};
    signal.throwIfAborted();
    const { data } = store;
    const snapshot = (): Snapshot => ({ selected: data.selected, state: this.state && { ...this.state } });
    if (request.type === 'current') return snapshot();
    if (request.type === 'inspect') {
      const results = await Promise.allSettled([...this.adapters.values()].map(a => this.discover(a, project, signal, store)));
      if (signal.aborted) return {};
      const targets: Target[] = [], errors: Text[] = [];
      for (const result of results) {
        if (result.status === 'fulfilled') targets.push(...result.value.map(row => row.target));
        else errors.push(diagnostic(result.reason));
      }
      return { ...snapshot(), targets, errors };
    }
    if (this.task || this.state?.stopping) throw failure('workbench.busy');
    if (this.state?.stopping) throw failure('workbench.busy');
    if (this.state?.canExit && request.type !== 'build' && request.type !== 'latest') throw failure('runtime.active');
    if (request.type === 'build' || request.type === 'run' || request.type === 'deploy') {
      if (!data.selected || request.target !== data.selected) throw failure('runtime.missingTarget');
      const state = await this.execute(project, request, store);
      return { selected: data.selected, state };
    }
    if (request.type !== 'select' && request.type !== 'configure' && request.type !== 'latest') throw failure('runtime.unsupportedAction');
    const { target, installation, saved } = await this.resolve(request.target, project, signal, store);
    if (request.type === 'latest') {
      if (!target.capabilities.latest || !installation.latest) throw failure('runtime.unsupportedAction');
      await installation.latest();
      return snapshot();
    }
    if (target.issue) throw new EditorError(target.issue);
    let version = target.version;
    if (request.type === 'configure') {
      if (request.version !== target.version) throw failure('runtime.versionChanged');
      if (installation.versionField) {
        const field = target.fields.find(f=>f.key===installation.versionField);
        const value = request.settings[installation.versionField] ?? target.version;
        if (field?.kind !== 'choice' || typeof value !== 'string' || !field.options.some(o=>o.value===value))
          throw failure('runtime.versionChanged');
        version = value;
      }
      data.profiles[target.id] = await installation.configure(saved, request.settings, this.approved.get(target.id) ?? new Set());
    } else if (!target.configured) throw failure('runtime.configure');
    signal.throwIfAborted();
    // Some installations need no settings and can be selected immediately.
    if (data.profiles[target.id] === undefined) data.profiles[target.id] = {};
    data.selected = target.id;
    data.versions[target.id] = version;
    // Resolve from this transaction's pins. A parallel inspection can still
    // describe the previous version until store.save has completed.
    const configuredTarget = installation.versionField && request.type==='configure'
      ? (await this.resolve(target.id, project, signal, store)).target : undefined;
    if (configuredTarget && configuredTarget.version !== version) throw failure('runtime.versionChanged');
    signal.throwIfAborted();
    await store.save();
    signal.throwIfAborted();
    this.release();
    this.approved.clear();
    return configuredTarget ? {...snapshot(),configuredTarget} : snapshot();
  }

  private async execute(project: ProjectInfo, request: Operation, store: RuntimeStore) {
    // A standalone build never takes over the live monitor or process handle.
    const alongside = request.type === 'build' && (this.state?.monitoring || this.state?.canExit);
    if (!alongside) this.release();
    const controller = this.host.controller();
    const { signal } = controller;
    const state: RunState = {
      id: this.host.uuid(), target: request.target, started: Date.now(), action: request.type,
      ...(request.context ? {profile:{id:request.context.profile, version:project.version}} : {}),
      phase: 'checking', cancellable: true, deployed: false, launch: 'none', canExit: false, monitoring: false, log: 'off',
    };
    if (!alongside) this.state = state;
    this.task = { controller, state };
    const update = (lines?: LogRecord[]) => this.emit(state, lines);
    const report: BuildContext['report'] = (message, level = 'info', link) =>
      update([{ origin: 'runtime', source: state.info?.platform ?? 'Runtime', time: clock(), message, level, link: location(link) }]);
    update();
    try {
      const { target, installation, saved, scope } = await this.resolve(request.target, project, signal, store);
      state.info = info(target);
      if(installation.runProfile)state.profile=installation.runProfile;
      if (target.issue) throw new EditorError(target.issue);
      if (target.changedVersion) throw failure('runtime.versionChanged');
      if (!target.configured) throw failure('runtime.configure');
      const caps = target.capabilities;
      if ((request.type === 'deploy' && !caps.deploy) || (request.type === 'run' && caps.launch === 'none'))
        throw failure('runtime.unsupportedAction');
      state.phase = 'building';
      report(msg('runtime.status', { id: state.id.slice(0, 5), version: target.version, target: target.name }));
      if (state.profile) report(msg('project.runtimeProfile', {profile:state.profile.id, version:state.profile.version}));
      const beginCommit = () => {
        signal.throwIfAborted();
        if (state.phase !== 'deploying' || state.deployed) throw failure('runtime.unsupportedAction');
        if (state.cancellable) { state.cancellable = false; update(); }
      };
      const build = await installation.build({
        project, action: request.type, owner: store.data.owner, inputs: request.inputs, signal, report,
        beginCommit,
        commit: async (receipt, checks) => {
          if (typeof checks?.beforeSave !== 'function' || typeof checks.afterSave !== 'function')
            throw failure('runtime.invalidAdapter');
          await this.host.verifyView(project.path);
          beginCommit();
          await store.saveDeployment(target.id, target.version, scope, receipt, checks);
          state.deployed = true;
        },
      }, saved, store.data.deployments[scope]);
      await this.host.verifyView(project.path);
      signal.throwIfAborted();
      if (request.type === 'build') {
        state.phase = 'complete';
        state.cancellable = false;
        report(msg('runtime.built'));
        return { ...state };
      }
      if (caps.deploy !== !!build.deploy || caps.monitor !== !!build.monitor ||
          (caps.launch !== 'none') !== !!build.launch) throw failure('runtime.invalidAdapter');
      if (build.deploy) {
        state.phase = 'deploying';
        update();
        await build.deploy();
        signal.throwIfAborted();
        state.deployed = true;
      }
      state.cancellable = false;
      state.stopPolicy = build.stopPolicy;
      if (build.monitor && (request.type==='run' || !build.monitorRequiresLaunch))
        await this.listen(state, build.monitor, report);
      signal.throwIfAborted();
      if (request.type === 'run' && build.launch) {
        state.phase = 'launching';
        update();
        try {
          const result = await build.launch();
          if (signal.aborted && result.status === 'running') {
            result.exited?.catch(() => {});
            result.detach?.();
          }
          signal.throwIfAborted();
          state.launch = result.status;
          if (result.status === 'running') {
            if (build.cleanup) {
              const receipt = store.data.deployments[scope], cleanup = build.cleanup;
              this.cleanup = async () => {
                const current = await this.read(project);
                if (current.data.owner !== store.data.owner ||
                    JSON.stringify(current.data.deployments[scope]) !== JSON.stringify(receipt)) throw failure('errors.settingsChanged');
                await cleanup(receipt);
                delete current.data.deployments[scope];
                await current.save();
              };
            }
            this.detach = result.detach;
            this.exit = caps.terminate ? result.exit : undefined;
            state.canExit = !!this.exit;
            result.exited?.then(() => {
              if (state === this.state && !state.stopping && state.launch === 'running')
                this.finishing = this.finish(state, false, true);
            }, error => {
              if (state === this.state && !state.stopping && state.launch === 'running')
                report(diagnostic(error), 'warning');
            });
          }
          report(result.message, result.status === 'manual' ? 'warning' : 'info');
        } catch (error) {
          if(build.monitorRequiresLaunch)this.stopLogs();
          state.launch = 'failed';
          state.issue = diagnostic(error);
          report(state.issue, 'error');
        }
      }
      state.phase = state.launch === 'failed' ? 'failed' : 'complete';
    } catch (error) {
      state.issue = diagnostic(error);
      // A rollback error must stay visible even if cancellation started it.
      if (signal.aborted && error === signal.reason) {
        state.phase = 'cancelled';
        report(state.issue);
      } else {
        state.phase = 'failed';
        report(msg('runtime.error', { reason: state.issue }), 'error');
        throw error;
      }
    } finally {
      state.cancellable = false;
      update();
      if (this.task?.state === state) this.task = undefined;
    }
    return { ...state };
  }

  private async listen(state: RunState, create: (sink: LogSink) => Monitor, report: BuildContext['report']) {
    state.log = 'waiting';
    state.monitoring = true;
    const live = () => this.state === state && state.monitoring;
    const warn = (reason: Text) => {
      if (!live()) return;
      state.log = 'failed';
      if (state.probe) state.probe = {...state.probe, error:reason};
      report(msg('runtime.logError', { reason }), 'warning');
    };
    try {
      const monitor = this.monitor = create({ warn, observe: probe => {
        if (!live()) return;
        state.probe = probe;
        this.emit(state);
      }, status: (status, file) => {
        if (!live() || (state.log === status && state.file === file) ||
            (state.log === 'reading' && status === 'pending' && state.file === file)) return;
        state.file = file;
        state.log = status;
        if (status === 'disabled' || status === 'missing' || status === 'empty')
          report(msg('runtime.logStatus', { status: msg(status === 'disabled' ? 'runtime.disabled' :
            status === 'missing' ? 'runtime.missingLog' : 'runtime.empty'), path: file }), status === 'empty' ? 'info' : 'warning');
        else this.emit(state);
      }, write: (rows, file) => {
        if (!live() || !rows.length) return;
        state.file = file;
        state.log = 'reading';
        this.emit(state, rows.map(row => gameRecord(row, state.info!.platform)));
      } });
      await monitor.start();
    } catch (error) {
      if (live()) {
        this.monitor?.stop();
        this.monitor = undefined;
        warn(diagnostic(error));
        state.monitoring = false;
      }
    }
  }
}
