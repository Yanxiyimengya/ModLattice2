<script setup lang="ts">
import { t, msg, display, type Text } from '../electron/i18n';
import { computed, defineAsyncComponent, nextTick, onUnmounted, ref, shallowRef, watch, watchEffect } from 'vue';
import {versions} from '../electron/platforms/bedrock/compatibility/target';
import type {ReferenceContext} from './reference/model';
import { LButton, LDialog, LToast } from 'lattice-ui';
import { creatorDocs, type ProjectInfo, type ProjectSession, type Theme } from '../electron/api';
import { shortcutFor } from './settings/commands';
import EditorSettings from './EditorSettings.vue';
import { settings as preferences } from './editor/settings';
import Guide from './Guide.vue';
import AppMenu from './AppMenu.vue';
import Workbench from './Workbench.vue';
import { actionNames, displayProject, errorMessage, settings, samePath,
  type Action, type Layout, type Project, type ProjectAction } from './start/projects';
import RecentProjects from './start/RecentProjects.vue';
import ProjectDialog from './start/ProjectDialog.vue';
import ProjectImport from './start/ProjectImport.vue';
import StartIcon from './start/StartIcon.vue';

const projects = ref<Project[]>([]);
const session = ref<ProjectSession>();
const active = computed(() => projects.value.find(p => p.path === session.value?.project.path));
const workbench = ref<InstanceType<typeof Workbench>>();
const switching = ref(false);
const about = ref(false);
const guide = ref(false);
const ScriptHelp=defineAsyncComponent(()=>import('./reference/ScriptHelp.vue'));
const reference=shallowRef<ReferenceContext>();
const helpView=ref<InstanceType<typeof ScriptHelp>>();
const query = ref('');
const layout = ref<Layout>('list');
const preferencesOpen = ref(false);
const agentSettings = ref(false);
const appliedTheme = ref<Theme>(preferences.theme);
document.documentElement.dataset.theme = preferences.theme;
watchEffect(() => {
  const root = document.documentElement;
  root.dataset.accent = preferences.accent;
  root.dataset.font = preferences.font;
});
watchEffect(() => {
  window.desktop?.setZoom(preferences.zoom).catch(report);
});
const recent = ref<InstanceType<typeof RecentProjects>>();
const dialog = ref<InstanceType<typeof ProjectDialog>>();
const importer = ref<InstanceType<typeof ProjectImport>>();
const error = ref<Text>('');
const keys = computed<Record<Action, string>>(() => ({
  create: shortcutFor('createHome'), open: shortcutFor('open'), import: shortcutFor('import'),
}));
let lastFocus: HTMLElement | null = null;

const themeFadeMs = 180;
let themeTransition: ViewTransition | undefined;
// A renderer reload reuses the native window, including its previous button colors.
window.desktop?.setTheme(preferences.theme);
watch(() => preferences.theme, switchTheme, { flush: 'sync' });

async function switchTheme(next: Theme) {
  themeTransition?.skipTransition();
  themeTransition = undefined;

  const root = document.documentElement;
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches
      || root.dataset.theme === next) {
    root.dataset.theme = next;
    appliedTheme.value = next;
    await window.desktop?.setTheme(next);
    return;
  }

  root.style.setProperty('--theme-fade', themeFadeMs + 'ms');
  const transition = document.startViewTransition({
    types: ['theme'],
    // A skipped transition may still run its callback after another selection.
    update: async () => {
      root.dataset.theme = appliedTheme.value = preferences.theme;
      await nextTick();
    },
  });
  themeTransition = transition;

  // Switch the native caption symbols halfway through, or immediately if skipped.
  let timer: number | undefined;
  const midpoint = transition.ready.then(() => new Promise<void>(resolve => {
    timer = window.setTimeout(resolve, themeFadeMs / 2);
  }), () => {});
  await Promise.race([midpoint, transition.finished]);
  window.clearTimeout(timer);
  if (themeTransition === transition) await window.desktop?.setTheme(next);
  await transition.finished;
  if (themeTransition === transition) themeTransition = undefined;
}

window.desktop?.startupProject?.().then(opened=>{if(opened)return enter(async()=>opened);}).catch(report);
window.desktop?.recentProjects().then(items => {
  for (const item of items) {
    if (!projects.value.some(p => samePath(p.path, item.path))) projects.value.push(displayProject(item));
  }
}).catch(report);
const offClose = window.desktop?.onCloseRequest(async id => {
  try { return await closeProject(id); }
  catch (error) {
    const reason = errorMessage(error);
    const message = typeof reason === 'object' && reason.key === 'close.queue' ? reason : msg('close.failed', { reason });
    workbench.value?.reportError(message);
    notify(message);
    return false;
  }
});
const offCloseNotice = window.desktop?.onCloseNotice(key => projectProblem(msg(key)));
onUnmounted(() => { offClose?.(); offCloseNotice?.(); });

watchEffect(() => {
  const file = workbench.value?.state.filename;
  document.title = [file, active.value?.name, 'ModLattice 2'].filter(Boolean).join(' — ');
});

async function enter(open: () => Promise<ProjectSession>) {
  if (switching.value) return false;
  switching.value = true;
  try {
    if (workbench.value && !await workbench.value.canLeave()) return false;
    if (!active.value) lastFocus = document.activeElement as HTMLElement;
    const next = await open();
    const project = displayProject(next.project);
    if (next.convertedFrom) notify(msg('project.converted', { original: next.convertedFrom, destination: project.path }));
    else if (project.metadataWarning) notify(project.metadataWarning);
    projects.value = [project, ...projects.value.filter(p => !samePath(p.path, project.path)
      && (!next.convertedFrom || !samePath(p.path,next.convertedFrom)))];
    session.value = next;
    nextTick(() => document.querySelector<HTMLElement>('.workbench')?.focus({ preventScroll: true }));
    return true;
  } finally {
    switching.value = false;
  }
}

async function closeProject(requested?: string) {
  if(helpView.value&&!helpView.value.canLeave())return false;
  if (switching.value || (requested && session.value && session.value.id !== requested)) {
    notify(msg('close.switching'));
    return false;
  }
  const focus = document.activeElement;
  switching.value = true;
  let progress: number | undefined;
  try {
    if (workbench.value && !await workbench.value.canLeave()) return false;
    // On reload only the main process still knows the old session ID.
    const id = session.value?.id ?? requested;
    progress = window.setTimeout(() => notify(msg('close.wait')), 1200);
    if (id) await window.desktop.closeProject(id);
    session.value = undefined;
    await nextTick();
    if (requested) return true;
    if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
    lastFocus = null;
    return true;
  } finally {
    window.clearTimeout(progress);
    switching.value = false;
    if (session.value && focus instanceof HTMLElement) {
      await nextTick();
      if (focus.isConnected && document.activeElement === document.body) focus.focus({ preventScroll: true });
    }
  }
}

function imported(project: Project) {
  projects.value = [project, ...projects.value.filter(p => !samePath(p.path, project.path))];
  query.value = '';
  if (!active.value) nextTick(() => recent.value?.selectProject(project.path));
  notify(msg('project.imported', { name: project.name }));
}

async function submit(project: Project, folder: string, mode: 'create' | 'edit') {
  if (mode === 'edit') {
    const info = await window.desktop.editProject(project.path, project.metadataHash, settings(project));
    if (info.metadataWarning) notify(info.metadataWarning);
    const item = projects.value.find(p => p.path === project.path);
    if (item) Object.assign(item, displayProject(info, item));
    return true;
  }
  return enter(() => window.desktop.createProject(folder, settings(project)));
}

async function act(action: ProjectAction, project: Project) {
  if (project.metadataError) return;
  try {
    switch (action) {
      case 'open': await enter(() => window.desktop.openProject(project.path)); break;
      case 'edit':
        await dialog.value?.show('edit', project);
        break;
      case 'reveal': {
        const result = await window.desktop.revealFolder(project.path);
        if (result === 'parent') notify(msg('project.openedParent'));
        if (result === 'unavailable') notify(msg('project.cannotReveal'));
        break;
      }
      case 'favorite':
        await window.desktop.changeRecent(project.path, project.favorite ? 'unfavorite' : 'favorite');
        project.favorite = !project.favorite;
        break;
    }
  } catch (reason) {
    const message = errorMessage(reason);
    if (action === 'open' && typeof message === 'object' && message.key === 'recent.invalid') {
      project.metadataError = message;
      return;
    }
    report(reason);
  }
}

async function removeRecent(paths: string[]) {
  if (active.value || switching.value) return;
  switching.value = true;
  try {
    await window.desktop.removeRecent(paths);
    const removed = new Set(paths);
    projects.value = projects.value.filter(project => !removed.has(project.path));
    notify(msg('recent.removed', { count: removed.size }));
  } catch (reason) {
    report(reason);
  } finally {
    switching.value = false;
  }
}

function projectProblem(message?:Text) {
  if(workbench.value)workbench.value.reportError(message);
  else if(message)notify(message);
}
function notify(message: Text) {
  error.value = '';
  nextTick(() => { error.value = message; });
}

function report(reason:unknown) {
  const message=errorMessage(reason);
  workbench.value?.reportError(message);
  notify(message);
}

function updateProject(info:ProjectInfo) {
  const item = active.value;
  if (!item || !samePath(item.path,info.path) || dialog.value?.dirty) return;
  if (item.metadataHash === info.metadataHash && item.version === info.version && item.name === info.name &&
      item.platform === info.platform && JSON.stringify(item.experiments) === JSON.stringify(info.experiments)) return;
  Object.assign(item,displayProject(info,item));
}

async function command(id: string) {
  if (switching.value || importer.value?.busy) return;
  try {
    switch (id) {
      case 'create': await dialog.value?.show('create'); break;
      case 'open': {
        const path = await window.desktop.pickFolder(id);
        if (!path) return;
        if (!active.value || !samePath(active.value.path, path)) await enter(() => window.desktop.openProject(path));
        break;
      }
      case 'import': await importer.value?.show(); break;
      case 'agentSettings': case 'preferences': agentSettings.value = id === 'agentSettings'; preferencesOpen.value = true; break;
      case 'close': await closeProject(); break;
      case 'quit': await window.desktop.windowCommand('quit'); break;
      case 'edit': case 'favorite': case 'reveal':
        if (active.value) act(id, active.value);
        break;
      case 'search': recent.value?.focusSearch(); break;
      case 'clear': query.value = ''; recent.value?.focusSearch(); break;
      case 'list': case 'grid': layout.value = id; break;
      case 'official': window.open(creatorDocs, '_blank', 'noopener'); break;
      case 'guide': guide.value = true; break;
      case 'scriptHelp': {
        const view=workbench.value;
        const context=await view?.scriptContext();
        if(view===workbench.value)reference.value=context??{target:{version:versions[0]},symbol:''};
        break;
      }
      case 'about': about.value = true; break;
      case 'zoomIn': preferences.zoom = Math.min(150, preferences.zoom + 10); break;
      case 'zoomOut': preferences.zoom = Math.max(75, preferences.zoom - 10); break;
      case 'zoomReset': preferences.zoom = 100; break;
      case 'minimize': case 'maximize': case 'fullscreen':
        await window.desktop.windowCommand(id);
        break;
      default: await workbench.value?.command(id);
    }
  } catch (reason) {
    report(reason);
  }
}
</script>

<template>
  <AppMenu :active="active" :layout="layout" :query="query"
           :editor="workbench?.state"
           @command="command"/>
  <main v-show="!active" class="launcher" :aria-label="t('project.home')">
    <aside class="sidebar" :aria-label="t('project.actions')">
      <h2>{{ t('project.quickStart') }}</h2>
      <div class="actions">
        <LButton v-for="(key, action) in keys" :key="action" :label="actionNames[action]"
                 :variant="action === 'create' ? 'primary' : 'subtle'" :data-project-action="action"
                 :aria-keyshortcuts="key.replace('Ctrl+', 'Control+')" @click="command(action)">
          <StartIcon :name="action"/>
          <span>{{ actionNames[action] }}</span>
          <kbd>{{ key }}</kbd>
        </LButton>
      </div>
      <div class="launcher-help">
        <LButton variant="subtle" icon="info" :label="t('project.guide')" @click="command('guide')">
          <span>{{ t('project.guide') }}</span><kbd v-if="shortcutFor('guide')">{{ shortcutFor('guide') }}</kbd>
        </LButton>
      </div>
    </aside>
    <RecentProjects ref="recent" v-model:query="query" v-model:layout="layout" :projects="projects"
                    @action="act" @remove="removeRecent"/>
  </main>
  <Workbench v-if="active && session" ref="workbench" :key="session.id" :project="active" :theme="appliedTheme"
             :session="session.id" :converted-from="session.convertedFrom" :project-settings="dialog" :leaving="switching"
             @command="command" @notify="notify" @project="updateProject"/>
  <ProjectImport ref="importer" @imported="imported"/>
  <ProjectDialog ref="dialog" :active-path="active?.path" @problem="projectProblem" @localize="command('localize')" @manifests="command('manifests')" @runtime="command('gameSettings')" :projects="projects" :submit="submit"/>
  <EditorSettings v-model="preferencesOpen" :agent="agentSettings" :session="session?.id"/>
  <Guide v-model="guide" @reference="command('scriptHelp')"/>
  <ScriptHelp v-if="reference" ref="helpView" :context="reference" @close="reference=undefined"/>
  <LDialog v-model="about" v-no-tooltips :title="t('commands.about')">
    <div class="about"><img src="./start/mark.svg" alt="" width="38" height="38"/>ModLattice 2　v0.1.0</div>
  </LDialog>
  <LToast v-if="error" :key="display(error)" :message="display(error)"/>
</template>
