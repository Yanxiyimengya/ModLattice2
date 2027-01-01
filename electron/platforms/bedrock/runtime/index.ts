import type { ProjectInfo } from '../../../api';
import { runtimeInput, verifyView } from '../../../hosts/application/writes';
import { projectInfo } from '../project';
import { diagnostic, failure, msg } from '../../../i18n';
import type { LogProbe } from '../../../runtime/protocol';
import type { Installation, RuntimeAdapter } from '../../../runtime/adapter';
import { ContentLog, latest, inSession } from './contentLog';
import { configure, fields, migrate, packScope, profile, receipts } from './config';
import { deploy, removeTestPacks } from './deploy';
import { diagnosticAdapter } from './diagnostics';
import { compatibility, resolvePacks } from './packs';
import type { Target } from './types';
import { activate, detectTargets } from './windows';

export interface Host {
  detect: typeof detectTargets;
  launch: typeof activate;
  open?(file: string): Promise<void>;
}
export const windowsHost: Host = {
  detect: detectTargets, launch: activate,
};

export function bedrock(host = windowsHost, openLog?: Host['open']): RuntimeAdapter<AbortSignal> {
  const requestedUntil = new Map<string, number>();
  function bind(project: ProjectInfo, target: Target): Installation<AbortSignal> {
    const key = target.key;
    return {
      key, scope: packScope(target.packs),
      describe(value) {
        const saved = profile(value, key);
        const account = target.layout === 'GDK' ? target.worlds.split(/[\\/]/).at(-4) : 'LocalState';
        return {
          name: msg(target.edition === 'retail' ? 'runtime.retail' : 'runtime.preview'),
          version: target.version, instance: [target.layout, account].join(' · '),
          capabilities: {
            deploy: true, launch: target.direct ? 'direct' : 'manual', monitor: true, latest: true, terminate: target.direct,
            copy: [{ label: msg('runtime.reloadScripts'), value: '/reload' }, { label: msg('runtime.reloadAll'), value: '/reload all' }],
          },
          configured: !!saved.world, issue: compatibility(project, target),
          fields: fields(target, saved),
          details: [
            { label: msg('runtime.packs'), value: target.packs },
            { label: msg('runtime.world'), value: target.worlds },
            { label: msg('runtime.logs'), value: target.logs },
          ],
        };
      },
      configure: (saved, values, approved) => configure(target, project, profile(saved, key), values, approved),
      async latest() {
        const file = await latest(target.logs);
        if (!file) throw failure('runtime.noLog', { path: target.logs });
        if (host.open) return host.open(file);
        if (!openLog) throw failure('runtime.unsupportedAction');
        await openLog(file);
      },
      async build(ctx, value, receipt) {
        await verifyView(project.path);
        ctx.signal.throwIfAborted();
        const saved = profile(value, key);
        const world = saved.worlds.find(w => w.id === saved.world);
        if (!world) throw failure('runtime.worldConflict');
        const previous = receipts(receipt);
        const packs = await runtimeInput(project, (input, pins) =>
          resolvePacks(input, target, saved.dependencies, ctx.owner, pins, ctx.signal), ctx.inputs);
        const current = await projectInfo(project.path);
        if (current.metadataError || current.metadataHash !== project.metadataHash)
          throw failure('errors.file', { path: 'lattice/project.json', reason: current.metadataError ?? msg('errors.settingsChanged') });
        ctx.signal.throwIfAborted();
        if (ctx.action === 'build') {
          for (const p of packs) ctx.report(msg('runtime.buildInfo', { role: p.role, name: p.name,
            version: p.version.join('.'), hash: p.hash.slice(0, 12) }));
          return {};
        }
        const adapt = diagnosticAdapter(packs);
        return {
          stopPolicy: saved.stopPolicy ?? 'game',
          async deploy() {
            const result = await deploy(target, world, ctx.owner, packs, previous, ctx.commit, ctx.signal, ctx.beginCommit);
            for (const p of result.packs) ctx.report(msg('runtime.deployInfo', { role: p.role, name: p.name,
              version: p.version, hash: p.hash.slice(0, 12), status: msg(p.changed ? 'runtime.installed' : 'runtime.unchanged') }));
            if (result.warnings.length) ctx.report(msg('runtime.rollback', { path: result.warnings.join(', ') }), 'warning');
            ctx.report(msg('runtime.deploy', { world: world.name }));
          },
          cleanup: receipt => removeTestPacks(target.packs,ctx.owner,receipts(receipt)),
          monitor(sink) {
            const started = Date.now();
            let count = 0, errors = 0, outdated = false;
            let probe: LogProbe = {folder:target.logs};
            const publish = () => sink.observe?.({...probe,records:count,
              activity:outdated && !count ? 'outdated' : probe.activity});
            return new ContentLog(target.logs, (file, rows) => {
              const lines = rows.filter(row => inSession(row, started)).map(adapt);
              if (!lines.length) { outdated=true; publish(); return; }
              count += lines.length;
              errors += lines.filter(line => line.level === 'error').length;
              publish();
              sink.write(lines, file);
              for (const line of lines) if (line.discovered) ctx.report(msg('runtime.discovered', { name: line.discovered }));
            }, reason => {
              probe = {...probe,error:reason};
              publish();
              sink.warn(reason);
            }, sink.status, target.worlds, () => {
              if (count) ctx.report(msg('runtime.summary', { count, errors }));
              else ctx.report(msg('runtime.noRecords', { path: target.logs }), 'warning');
            }, observation => {
              probe={...observation,error:observation.error ?? probe.error};
              publish();
            });
          },
          async launch() {
            const params = { world: world.name };
            if (target.running) return { status: 'manual', message: msg('runtime.running', params) };
            if (!target.direct || saved.method === 'manual') return { status: 'manual', message: msg('runtime.manual', params) };
            // Store activation can return before a helper process appears.
            // A second request is suppressed only for this installation.
            if (Date.now() < (requestedUntil.get(key) ?? 0)) return { status: 'requested', message: msg('runtime.pending') };
            ctx.signal.throwIfAborted();
            let owned;
            try { owned = await host.launch(target, world.id, saved.method, ctx.signal); }
            catch (error) {
              if (ctx.signal.aborted) {
                requestedUntil.set(key, Date.now() + 15000);
                ctx.signal.throwIfAborted();
              }
              throw failure('runtime.failed', { ...params, reason: diagnostic(error) });
            }
            if (owned?.exited && typeof owned.exit === 'function')
              return { ...owned, status: 'running', message: msg('runtime.opened', params) };
            requestedUntil.set(key, Date.now() + 15000);
            return { status: 'requested', message: msg('runtime.requested', params) };
          },
        };
      },
    };
  }
  return {
    id: 'bedrock', name: 'Bedrock', migrate,
    async discover(project, signal) {
      return (await host.detect(signal)).map(target => bind(project, target));
    },
  };
}
