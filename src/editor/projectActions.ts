import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import type { ProjectBuild, ProjectHistory, ProjectInfo } from '../../electron/api';
import { diagnostic, failure, msg, type Text } from '../../electron/i18n';

interface Host {
  busy():boolean;
  dirty():boolean;
  settle():Promise<void>;
  changed(project:ProjectInfo):void;
  reload():Promise<void>;
  log(message:Text):void;
  notify(message:Text):void;
  problem(message:Text):void;
}

export interface ProjectActions {
  active:string;
  profiles:ProjectBuild['profiles'];
  runtime?:NonNullable<ProjectBuild['runtime']> & { version:string };
  busy:boolean;
  dirty:boolean;
  canUndo:boolean;
  canRedo:boolean;
}

export function useProjectActions(session:string,host:Host) {
  const build = shallowRef<ProjectBuild>();
  const history = shallowRef<ProjectHistory>();
  const working = ref(false);
  const changing = ref(false);
  let disposed = false, paused = false, generation = 0, timer:number|undefined;
  const runtime = computed(() => {
    const selected = build.value?.runtime;
    if (!selected) return;
    const profile = build.value?.profiles.find(p=>p.id === selected.profile);
    return { ...selected, version:profile?.version ?? '' };
  });
  const state = computed<ProjectActions>(()=>({
    runtime:runtime.value,
    active:build.value?.active ?? '',profiles:build.value?.profiles ?? [],
    busy:working.value || host.busy(),dirty:host.dirty(),
    canUndo:!!history.value?.canUndo,canRedo:!!history.value?.canRedo,
  }));
  async function status() {
    if (disposed || paused) return;
    const ticket = ++generation;
    const [next,profiles] = await Promise.all([
      window.desktop.projectHistory(session,'status'),window.desktop.projectBuild(session,{ type:'list' }),
    ]);
    if (disposed || ticket !== generation) return;
    if (next.revision !== profiles.revision) return schedule();
    history.value = next;
    build.value = profiles;
    host.changed(next.project);
  }
  function schedule() {
    if (working.value || disposed || paused) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(()=>void status().catch(error=>{
      if (!disposed && !paused) host.problem(diagnostic(error));
    }),60);
  }
  function pauseStatus(value:boolean) {
    if (paused === value) return;
    paused = value;
    ++generation;
    window.clearTimeout(timer);
    if (!paused) schedule();
  }
  async function execute(id:string) {
    const profile = id.startsWith('projectProfile:') ? id.slice('projectProfile:'.length) : undefined;
    const run = id === 'runtimeProfileAuto' || id.startsWith('runtimeProfile:');
    const choice = id === 'runtimeProfileAuto' ? undefined : id.slice('runtimeProfile:'.length);
    const action = id === 'projectUndo' ? 'undo' : id === 'projectRedo' ? 'redo' : undefined;
    const type = id === 'projectClear' ? 'clear' : id === 'projectRebuild' ? 'rebuild' :
      id === 'projectBuild' ? 'build' : undefined;
    if (profile === undefined && !run && !action && !type) return;
    const before = build.value;
    if (working.value || host.busy()) return host.problem(msg('workbench.busy'));
    if (profile && profile === state.value.active) return;
    working.value = true;
    try {
      if (type !== 'clear') {
        await host.settle();
        if (disposed || host.busy()) return;
        if (host.dirty()) return host.problem(msg('project.resolveDrafts'));
      }
      ++generation;
      window.clearTimeout(timer);
      changing.value = !type;
      let message:Text;
      if (action) {
        const result = await window.desktop.projectHistory(session,action);
        if (disposed) return;
        history.value = result;
        host.changed(result.project);
        await host.reload();
        message = msg(action === 'undo' ? 'project.undone' : 'project.redone');
      } else if (run) {
        if (!before?.runtime) throw failure('project.runtimeStale');
        build.value = await window.desktop.projectBuild(session,{
          type:'runtimeProfile', profile:choice, revision:before.revision, generation:before.runtime.generation,
        });
        const selected = runtime.value;
        if (!selected) throw failure('project.runtimeStale');
        message = msg('project.runtimeProfile',{profile:selected.profile,version:selected.version});
      } else if (profile !== undefined) {
        build.value = await window.desktop.projectBuild(session,{type:'select',profile});
        if (disposed) return;
        await status();
        await host.reload();
        message = msg('project.profileChanged',{profile});
      } else if (type) {
        if (type !== 'clear') host.log(msg('project.building',{profile:state.value.active}));
        const result = await window.desktop.projectBuild(session,{type});
        if (disposed) return;
        build.value = result;
        if (type === 'clear') message = msg('project.cleared',{count:result.cleared ?? 0});
        else if (result.stats) message = msg('project.built',{profile:result.active,...result.stats});
        else return;
      } else return;
      if (!disposed) host.notify(message);
    } catch (reason) {
      if (!disposed) host.problem(diagnostic(reason));
    } finally {
      changing.value = false;
      working.value = false;
      schedule();
    }
  }
  schedule();
  onBeforeUnmount(()=>{ disposed = true; ++generation; window.clearTimeout(timer); });
  return { state, working, changing, schedule, execute, pauseStatus };
}
