<script setup lang="ts">
import { display, t } from '../electron/i18n';
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { LButton, LIcon, LMenu, LTooltip, type MenuItem } from 'lattice-ui';
import { chordOf, commands, shortcutFor, type Command } from './settings/commands';
import type { EditorState } from './editor/layout';
import type { Layout, Project } from './start/projects';

const props = defineProps<{
  active?: Project;
  layout: Layout;
  query: string;
  editor?: EditorState;
}>();
const emit = defineEmits<{ command: [id: string] }>();
const bar = ref<HTMLElement>();
const separator = (id: string): MenuItem => ({ id, label: '', separator: true });
const check = (id: string, label: string, on: boolean, disabled = false): MenuItem =>
  ({ id, label, icon: on ? 'check' : undefined, disabled });
interface TopMenu { name: string; key: string; disabled?: boolean; items: MenuItem[] }
function withBindings(items: readonly MenuItem[]): MenuItem[] {
  return items.map(item => {
    if (item.children) return { ...item, children: withBindings(item.children) };
    if (item.shortcut !== undefined || !Object.hasOwn(commands, item.id)) return item;
    return { ...item, shortcut: shortcutFor(item.id as Command) };
  });
}
const javaTarget=computed(()=>props.editor?.game?.targets.find(item=>item.selected&&item.id.startsWith('java:')));
const showRunProfile=computed(()=>{
  const targets=props.editor?.game?.targets??[];
  return !targets.some(t=>t.id.startsWith('java:')) || targets.some(t=>t.selected&&t.id.startsWith('bedrock:'));
});
const runProfile = computed(() => {
  if(javaTarget.value)return javaTarget.value.label;
  if(!showRunProfile.value)return '';
  const current = props.editor?.project.runtime;
  return current ? t('project.runtimeProfileLabel') : '';
});
const gameMenu = computed<MenuItem[]>(() => {
  const game = props.editor?.game;
  if (!game) return [];
  const actions: MenuItem[] = [];
  const project = props.editor?.project;
  if (project?.runtime && showRunProfile.value) {
    const { automatic, profile } = project.runtime;
    const platform = project.profiles.find(p=>p.id===project.active)?.platform;
    const locked = project.dirty || project.busy || game.busy || game.active;
    actions.push({ id:'runtimeProfiles', label:runProfile.value, icon:'sliders', children:[
      check('runtimeProfileAuto', t('project.runtimeAuto'), automatic, locked),
      separator('run-profiles'),
      ...project.profiles.filter(p=>p.platform===platform).map(p=>check('runtimeProfile:'+p.id,
        p.id+' '+p.version+(p.supported ? '' : ' '+t('project.unsupported')),
        !automatic && p.id===profile, locked || !p.supported)),
    ]}, separator('game-installations'));
  }
  for (const item of game.targets) actions.push({
    id:'runtime-target:'+item.id, label:item.label, disabled:game.busy || game.canExit,
    icon:item.selected?'check':item.id.startsWith('java:')?'code':'layers',
  });
  if (game.targets.length) actions.push(separator('targets'));
  if (game.run) actions.push({ id: 'runGame', label: t('commands.runGame'), icon: 'arrowUpRight', disabled: game.busy || game.canExit });
  actions.push({ id: 'buildGame', label: t('runtime.build'), icon: 'layers', disabled: game.busy });
  if (game.deploy) actions.push({ id: 'deployGame', label: t('commands.deployGame'), icon: 'reset', disabled: game.busy || game.canExit });
  if (game.cancellable) actions.push({ id: 'cancelRun', label: game.cancelLabel, icon: 'close' });
  if (game.active) actions.push({ id: 'stopGame', label: game.stopLabel, icon: 'close', disabled: game.busy });

  actions.push(separator('game-tools'), { id: 'gameSettings', label: t('runtime.title'), icon: 'settings', disabled: game.busy || game.canExit });
  if (game.latest) actions.push({ id: 'gameLog', label: t('runtime.latest'), icon: 'file', disabled: game.busy });
  if (game.copy.length) actions.push(separator('game-reload'));
  game.copy.forEach((item, index) => actions.push({ id: 'runtime-copy:' + index, label: display(item.label), icon: 'copy' }));
  return withBindings(actions);
});
const menus = computed(() => {
  const editing = !!props.active;
  const doc = props.editor;
  const text = !!doc?.text;
  const selection = text || !!doc?.pixels;
  const hasFile = !!doc?.filename;
  const project = doc?.project;
  const locked = !project || project.busy || project.dirty;
  // Item export targets are selected in the export dialog, outside the active editor profile.
  const profiles = project?.profiles.filter(p=>p.platform!=='java'||!/^java-(fabric|forge|neoforge)$/.test(p.id)).map(p=>check('projectProfile:'+p.id,
    p.id+' '+p.platform+' '+p.version+(p.supported ? '' : ' '+t('project.unsupported')),
    p.id === project.active,locked || !p.supported)) ?? [];
  const canCreate = doc?.sections.some(id => id === 'assets' || id === 'content');
  const projectItems: MenuItem[] = [
    { id: 'create', label: t('menu.create'), shortcut: shortcutFor(editing ? 'create' : 'createHome'), icon: 'plus' },
    { id: 'open', label: t('menu.open'), icon: 'folder' },
    { id: 'import', label: t('menu.import'), icon: 'file' },
  ];
  const closeProjectItem: MenuItem = {
    id: 'close', label: t('commands.close'), shortcut: shortcutFor(hasFile ? 'close' : 'closeEmpty'), icon: 'close', disabled: !editing,
  };
  const file: MenuItem[] = [
    { id: 'moreResources', label: t('menu.newResource'), disabled: !canCreate, icon: 'plus' },
    { id: 'newFile', label: doc?.resourceOnly
      ? t('studio.new', { kind: t('kind.particle') }) : t('menu.newFile'),
      disabled: !canCreate, icon: doc?.resourceOnly ? 'star' : 'layers' },
    { id: 'filter', label: t('menu.filter'), icon: 'search' },
    separator('save-line'),
    { id: 'save', label: t('commands.saveProject'), icon: 'save', disabled: !doc?.projectDirty || doc.projectSaving },
    { id: 'saveFile', label: t('commands.saveFile'), icon: 'file', disabled: !doc?.dirty || doc.saving },
    { id: 'saveAs', label: t('menu.saveAs'), icon: 'copy', disabled: !text || doc?.saving },
    { id: 'reload', label: t('menu.reload'), icon: 'reset', disabled: !hasFile || doc?.saving },
    { id: 'closeTab', label: t('menu.closeTab'), icon: 'close', disabled: !hasFile || doc?.saving },
    separator('project-line'),
    { id: 'projectMenu', label: t('menu.projectMenu'), icon: 'folder', children: projectItems },
    closeProjectItem,
    separator('quit-line'),
    { id: 'quit', label: t('commands.quit'), icon: 'close' },
  ];
  const homeFile: MenuItem[] = [
    ...projectItems,
    closeProjectItem,
    separator('quit-line'),
    { id: 'quit', label: t('commands.quit'), icon: 'close' },
  ];
  const groups: TopMenu[] = [
    { name: t('shortcuts.files'), key: 'f', items: editing ? file : homeFile },
    { name: t('menu.edit'), key: 'e', items: editing ? [
      { id: 'undo', label: t('commands.undo'), icon: 'reset', disabled: !doc?.undo },
      { id: 'redo', label: t('commands.redo'), icon: 'reset', disabled: !doc?.redo },
      separator('project-history'),
      { id: 'projectUndo', label: t('project.undo'), icon:'reset', disabled: locked || !project?.canUndo },
      { id: 'projectRedo', label: t('project.redo'), icon:'reset', disabled: locked || !project?.canRedo },
      separator('selection'),
      { id: 'cut', label: t('commands.cut'), icon: 'minus', disabled: !selection },
      { id: 'copy', label: t('commands.copy'), icon: 'copy', disabled: !selection },
      { id: 'paste', label: t('commands.paste'), icon: 'file', disabled: !selection },
      { id: 'selectAll', label: t('commands.selectAll'), icon: 'checkbox', disabled: !selection },
      separator('find-line'),
      { id: 'find', label: t('commands.find'), icon: 'search', disabled: !text },
      { id: 'replace', label: t('commands.replace'), icon: 'text', disabled: !text },
    ] : [
      { id: 'search', label: t('commands.search'), icon: 'search' },
      { id: 'clear', label: t('menu.clear'), icon: 'close', disabled: !props.query },
    ] },
    { name: t('shortcuts.project'), key: 'p', disabled: !editing, items: [
      { id: 'edit', label: t('menu.projectSettings'), icon: 'settings', disabled: !!props.active?.metadataError },
      { id: 'localize', label: t('menu.localize'), icon: 'text', disabled: !!doc?.sections.includes('world') },
      separator('resources'),
      { id: 'refresh', label: t('menu.refresh'), icon: 'reset' },
      { id: 'reveal', label: t('menu.reveal'), icon: 'folderFilled' },
      separator('build-line'),
      { id:'projectBuildMenu',label:t('project.buildMenu'),icon:'layers',children:[
        { id:'projectProfiles',label:project?.active ? t('project.profile',{profile:project.active}) : t('project.profiles'),
          icon:'sliders',children:profiles,disabled:!profiles.length },
        separator('project-build'),
        { id:'projectBuild',label:t('project.build'),icon:'layers',disabled:locked },
        { id:'projectRebuild',label:t('project.rebuild'),icon:'reset',disabled:locked },
        { id:'projectClear',label:t('project.clear'),icon:'minus',disabled:!project || project.busy },
        ...(project?.dirty ? [{id:'projectPending',label:t('project.resolveDrafts'),icon:'info' as const,disabled:true}] : []),
      ] },
      ...(doc?.game ? [{ id: 'runtime', label: t('runtime.group'), icon: 'arrowUpRight' as const, children: gameMenu.value }] : []),
      { id: 'export', label: t('menu.export'), icon: 'save' },
      separator('advanced-line'),
      { id: 'advanced', label: t('menu.advanced'), icon: 'code', children: [
        { id: 'native', label: t('menu.native'), icon: 'code' },
        { id: 'copyContext', label: t('menu.copyContext'), icon: 'copy' },
      ] },
    ] },
    { name: t('menu.view'), key: 'v', items: [
      ...editing ? [
        ...(doc?.sections.length ? [check('primaryPanel', doc.sections.includes('world') ? t('kind.world') : t('commands.primaryPanel'), doc.tools.resources)] : []),
        check('inspector', t('commands.inspector'), !!doc?.tools.inspector),
        check('agent', t('agent.title'), !!doc?.tools.agent),
        check('console', t('commands.console'), !!doc?.tools.console),
        separator('layout-line'),
        { id: 'reset', label: t('menu.resetLayout'), icon: 'reset' as const },
      ] : [
        check('list', t('commands.list'), props.layout === 'list'),
        check('grid', t('commands.grid'), props.layout === 'grid'),
        separator('window-line'),
      ],
      { id: 'fullscreen', label: t('commands.fullscreen'), icon: 'panel' },
    ] },
    { name: t('menu.editor'), key: 't', items: [
      ...editing ? [
        { id: 'world-scene', label: t('menu.worldScene'), icon: 'vector3' as const },
        {
          id: 'code', label: t('shortcuts.code'), icon: 'code' as const, disabled: !text, children: [
            check('wrap', t('commands.wrap'), !!doc?.wrap),
            { id: 'format', label: t('commands.format'), icon: 'sliders' as const, disabled: !/\.(jsonc?|[cm]?js|ts)$/i.test(doc?.filename ?? '') },
            { id: 'palette', label: t('menu.palette'), icon: 'command' as const },
          ],
        },
        separator('settings-line'),
      ] : [],
      { id: 'preferences', label: t('menu.preferences'), icon: 'settings' },
    ] },
    { name: t('menu.help'), key: 'h', items: [
      { id: 'guide', label: t('menu.guide'), icon: 'list' },
      { id: 'scriptHelp', label: t('commands.scriptHelp'), icon: 'code' },
      { id: 'official', label: t('menu.official'), icon: 'arrowUpRight' },
      separator('help'),
      { id: 'about', label: t('menu.about'), icon: 'info' },
    ] },
  ];
  return groups.map(group => ({ ...group, items: withBindings(group.items) }));
});

function triggers() {
  return Array.from(bar.value!.querySelectorAll<HTMLButtonElement>('.menu-trigger'));
}

function switchMenu(index: number, hover = false) {
  const buttons = triggers();
  const current = buttons.find(b => b.getAttribute('aria-expanded') === 'true');
  if (buttons[index]?.disabled) return;
  if ((hover && !current) || current === buttons[index]) return;
  current?.click();
  buttons[index].click();
}

function navigate(event: KeyboardEvent) {
  if (event.defaultPrevented || (event.target instanceof Element && event.target.closest('.l-menu-list:not([data-depth="0"])'))) return;
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const buttons = triggers();
  const at = buttons.findIndex(b => b.getAttribute('aria-expanded') === 'true' || b === event.target);
  if (at < 0) return;
  event.preventDefault();
  let next = at;
  do {
    next = (next + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
  } while (buttons[next].disabled);
  if (buttons[at].getAttribute('aria-expanded') === 'true') switchMenu(next);
  else buttons[next].focus();
}

function findAction(items: readonly MenuItem[], shortcut: string): MenuItem | undefined {
  for (const item of items) {
    if (item.disabled || item.separator) continue;
    if (item.shortcut && item.shortcut === shortcut) return item;
    const match = item.children && findAction(item.children, shortcut);
    if (match) return match;
  }
}

async function shortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || document.querySelector('.shortcut-recorder[open]')) return;
  let chord = chordOf(event);
  if (!chord) return;
  const key = event.key.toLowerCase();
  const ctrl = event.ctrlKey || event.metaKey;
  const modal = document.querySelector('dialog[open]');
  if (modal && props.active && chord === shortcutFor('save') && document.querySelectorAll('dialog[open]').length === 1
    && modal.matches('.project-dialog:has(.save-settings), .language-dialog, .quest-dialog:has([data-hud=false] [data-quest-apply]:enabled)')) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) emit('command', 'save');
    return;
  }
  if (modal && !modal.matches('.editor-settings')) return;
  const zoom = (['zoomIn', 'zoomOut', 'zoomReset'] as const).find(id => shortcutFor(id) === chord);
  if (zoom) {
    event.preventDefault();
    event.stopPropagation();
    emit('command', zoom);
    return;
  }
  if (modal) return;
  if (event.altKey && !ctrl && !event.shiftKey) {
    const index = menus.value.findIndex(item => !item.disabled && item.key === key);
    if (index >= 0) {
      event.preventDefault();
      switchMenu(index);
    }
    return;
  }
  if (chord === shortcutFor('focusMenu')) {
    event.preventDefault();
    triggers()[0].focus();
    return;
  }
  // Leave selection, clipboard and native undo stacks to the focused control.
  if (['Ctrl+X', 'Ctrl+C', 'Ctrl+V', 'Ctrl+A'].includes(chord)) return;
  if (chord === 'Ctrl+Shift+Z') chord = 'Ctrl+Y';
  const inEditor = event.target instanceof Element && event.target.closest('.monaco-editor');
  if (['Ctrl+Z', 'Ctrl+Y'].includes(chord) && (!props.editor?.visual || inEditor ||
      (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable=true]')))) return;
  if (chord === 'Ctrl+K' && !props.active) chord = shortcutFor('search');
  if (chord === shortcutFor('close') && props.active && !props.editor?.filename) chord = shortcutFor('closeEmpty');
  const direct = ([
    'minimize', 'maximize',
    ...(props.editor?.multipleTabs ? ['prevTab', 'nextTab'] as const : []),
  ] as const).find(id => shortcutFor(id) === chord);
  if (direct) {
    event.preventDefault();
    event.stopPropagation();
    emit('command', direct);
    return;
  }
  const match = () => findAction(menus.value.flatMap(menu => menu.disabled ? [] : menu.items), chord);
  let action = match();
  const save = props.active && (chord === shortcutFor('save') || chord === shortcutFor('saveFile'));
  const run = props.editor?.game && (chord === shortcutFor('runGame') || chord === shortcutFor('deployGame'));
  // Monaco also registers these defaults. Retire the old chord after a rebind.
  const moved = inEditor && (['find', 'replace', 'format', 'palette'] as const)
    .some(id => commands[id].initial === chord && shortcutFor(id) !== chord);
  if (!action && !save && !run && !moved) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat && (save || run)) return;
  if ((event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) &&
      event.target.closest('.workbench') && !inEditor && (save || run || event.target.closest('.inspector'))) {
    // The first edit can still be in LTree, so the save item may be disabled.
    // Workbench awaits commitRename() before checking the document's dirty flag.
    if (event.target.closest('.l-tree-rename')) {
      if (save) emit('command', chord === shortcutFor('save') ? 'save' : 'saveFile');
      else if (action) emit('command', action.id);
      return;
    }
    event.target.blur();
    await nextTick();
    action = match();
  }
  if (!action) return;
  bar.value?.querySelector<HTMLButtonElement>('[aria-expanded=true]')?.click();
  emit('command', action.id);
}

onMounted(() => window.addEventListener('keydown', shortcut, true));
onUnmounted(() => window.removeEventListener('keydown', shortcut, true));
</script>

<template>
  <header class="application-bar">
    <div class="brand">
      <img src="./start/mark.svg" alt="" width="23" height="23"/>
      <span>ModLattice <b>2</b></span>
    </div>
    <nav ref="bar" :aria-label="t('menu.bar')" @keydown="navigate">
      <LMenu v-for="(menu, i) in menus" :key="menu.key" :label="menu.name" :items="menu.items" :disabled="menu.disabled"
             @select="emit('command', $event)">
        <template #trigger="{ opened, controls, toggle }">
          <LButton variant="subtle" class="menu-trigger" :disabled="menu.disabled" aria-haspopup="menu" :aria-expanded="opened" :aria-controls="controls"
                  @mouseenter="switchMenu(i, true)" @click="toggle">
            {{ menu.name }}
          </LButton>
        </template>
      </LMenu>
    </nav>
    <span v-if="active" class="project-title">{{ active.name }}</span>
    <div class="bar-end">
      <div v-if="editor?.game" class="game-tools" role="group" :aria-label="t('runtime.group')">
        <span v-if="editor.game.label" class="game-state">{{ editor.game.label }}</span>
        <LTooltip v-if="editor.game.run" :text="[t('commands.runGame') + ' ' + shortcutFor('runGame'),runProfile].filter(Boolean).join('\n')">
          <LButton class="run-game" variant="subtle" :label="t('commands.runGame')" :disabled="editor.game.busy || editor.game.canExit"
                   @click="emit('command','runGame')"><span class="run-shape" aria-hidden="true"/></LButton>
        </LTooltip>
        <LTooltip v-if="editor.game.cancellable" :text="editor.game.cancelLabel">
          <LButton class="cancel-run" variant="subtle" :label="editor.game.cancelLabel"
                   @click="emit('command','cancelRun')"><span class="stop-shape" aria-hidden="true"/></LButton>
        </LTooltip>
        <LTooltip v-else-if="editor.game.active" :text="editor.game.stopLabel">
          <LButton class="stop-game" variant="subtle" :label="editor.game.stopLabel" :disabled="editor.game.busy"
                   @click="emit('command','stopGame')"><span class="stop-shape" aria-hidden="true"/></LButton>
        </LTooltip>
        <LMenu class="target-menu" :items="gameMenu" :label="t('runtime.group')" @select="emit('command', $event)">
          <template #trigger="{ opened, controls, toggle }">
            <LButton class="game-menu" variant="subtle" :label="t('runtime.title') + ' / ' + editor.game.title"
                     aria-haspopup="menu" :aria-expanded="opened" :aria-controls="controls" @click="toggle">
              <span class="target-name" :title="javaTarget?editor.game.description:[editor.game.description,runProfile].filter(Boolean).join('\n')">{{ editor.game.title }}</span><LIcon name="chevronDown"/>
            </LButton>
          </template>
        </LMenu>
      </div>
      <div class="bar-actions" :class="{ divided: !!editor?.game }">
        <LTooltip v-if="active && editor" :text="t('commands.filter') + ' ' + shortcutFor('filter')">
          <LButton class="bar-icon" variant="subtle" icon="search" icon-only :label="t('commands.filter')"
                   @click="emit('command','filter')"/>
        </LTooltip>
        <LTooltip :text="t('commands.preferences') + ' ' + shortcutFor('preferences')">
          <LButton class="bar-icon" variant="subtle" icon="settings" icon-only :label="t('commands.preferences')"
                   @click="emit('command','preferences')"/>
        </LTooltip>
      </div>
    </div>
  </header>
</template>

<style scoped>
.application-bar {
  display: flex;
  align-items: center;
  height: max(36px, env(titlebar-area-height, 36px));
  padding: 0 calc(100% - env(titlebar-area-width, 100%)) 0 12px;
  background: var(--chrome);
  border-bottom: 1px solid var(--l-line-strong);
  z-index: 10;
  app-region: drag;
  user-select: none;
}
.brand {
  display: flex;
  gap: 7px;
  align-items: center;
  margin-right: 18px;
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
}
.brand b { color: var(--l-accent); font-weight: 600; }
.brand img { -webkit-user-drag: none; }
nav { display: flex; app-region: no-drag; }
.bar-end { display: flex; align-items: center; min-width: 0; margin: 0 6px 0 auto; gap: 4px; app-region: no-drag; --l-control-h: 26px; }
.game-tools, .bar-actions { display: flex; align-items: center; min-width: 0; gap: 2px; }
.bar-actions.divided { padding-left: 6px; border-left: 1px solid var(--l-line-strong); }
.bar-icon { color: var(--l-text-2); }
.bar-icon:hover { color: var(--l-text); }
.bar-icon :deep(.l-icon) { width: 15px; height: 15px; }
.target-menu { min-width: 30px; }
.game-menu { max-width: 100%; padding-inline: 5px; font-size: 12px; }
.target-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 194px; }
@media (max-width: 640px) { .target-name, .bar-actions { display: none; } }
.game-state { color: var(--l-text-2); font-size: 12px; margin-right: 7px; white-space: nowrap; }
.run-game, .stop-game, .cancel-run { width: var(--l-control-h); padding: 0; }
.run-shape { width: 0; height: 0; border: 6px solid transparent; border-left: 10px solid var(--l-accent); border-right: none; }
.stop-shape { width: 10px; height: 10px; background: var(--l-danger); border-radius: 1px; }
@media (max-width: 1350px) { .game-state { display: none; } }
@media (max-width: 800px) { .bar-end { margin-right: 1px; --l-control-h: 22px; } }
.menu-trigger {
  --l-control-h: 28px;
  padding-inline: 10px;
  white-space: nowrap;
  border-radius: 4px;
  color: var(--l-text);
}
.menu-trigger:disabled { color: var(--l-text-3); }
.menu-trigger:enabled:hover, .menu-trigger[aria-expanded="true"] { background: var(--l-line); }
.project-title {
  position: absolute;
  left: 50%;
  translate: -50% 0;
  max-width: min(26vw, 100vw - 990px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--l-text-2);
}
@media (max-width: 1060px) {
  .project-title { display: none; }
}
@media (max-width: 850px) {
  .menu-trigger { padding-inline: 7px; }
}
@media (max-width: 820px) {
  .brand span { display: none; }
  .brand { margin-right: 5px; }
  .menu-trigger { padding-inline: 5px; }
  .application-bar { padding-left: 6px; }
}
</style>
