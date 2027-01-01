import { t, msg, type Key } from '../../electron/i18n';
import { computed, ref } from 'vue';
import type { IconName } from 'lattice-ui';
import type { SettingSection } from './SettingsWindow.vue';

// A shortcut may be reused only when the two contexts cannot be active together.
const HOME = 1, EMPTY = 2, DOCUMENT = 4;
const PROJECT = EMPTY | DOCUMENT;
const GLOBAL = HOME | PROJECT;
function binding(label: Extract<Key, `commands.${string}`>, initial = '', scope = GLOBAL, fixed = false) {
  return { labelKey: label, get label() { return t(label); }, initial, scope, fixed };
}
export const commands = {
  createHome: binding('commands.createHome', 'Ctrl+N', HOME),
  create: binding('commands.create', '', PROJECT),
  open: binding('commands.open', 'Ctrl+O'),
  import: binding('commands.import', 'Ctrl+I'),
  list: binding('commands.list', '', HOME),
  grid: binding('commands.grid', '', HOME),
  search: binding('commands.search', 'Ctrl+F', HOME),
  newFile: binding('commands.newFile', 'Ctrl+N', PROJECT),
  moreResources: binding('commands.moreResources', 'Ctrl+Shift+N', PROJECT),
  filter: binding('commands.filter', 'Ctrl+P', PROJECT),
  save: binding('commands.saveProject', 'Ctrl+S', PROJECT),
  saveFile: binding('commands.saveFile', '', DOCUMENT),
  saveAs: binding('commands.saveAs', 'Ctrl+Shift+S', DOCUMENT),
  reload: binding('commands.reload', '', DOCUMENT),
  closeTab: binding('commands.closeTab', 'Ctrl+W', DOCUMENT),
  close: binding('commands.close', 'Ctrl+Shift+W', PROJECT),
  closeEmpty: binding('commands.closeEmpty', 'Ctrl+W', EMPTY),
  edit: binding('commands.edit', '', PROJECT),
  localize: binding('commands.localize', 'Ctrl+Alt+L', PROJECT),
  native: binding('commands.native', '', PROJECT),
  refresh: binding('commands.refresh', '', PROJECT),
  favorite: binding('commands.favorite', '', PROJECT),
  reveal: binding('commands.reveal', '', PROJECT),
  copyContext: binding('commands.copyContext', '', PROJECT),
  export: binding('commands.export', '', PROJECT),
  runGame: binding('commands.runGame', 'F5', PROJECT),
  deployGame: binding('commands.deployGame', 'Ctrl+F5', PROJECT),
  stopGame: binding('commands.stopGame', 'Shift+F5', PROJECT),
  primaryPanel: binding('commands.primaryPanel', 'Ctrl+B', PROJECT),
  inspector: binding('commands.inspector', '', PROJECT),
  console: binding('commands.console', 'Ctrl+J', PROJECT),
  reset: binding('commands.reset', '', PROJECT),
  prevTab: binding('commands.prevTab', 'Ctrl+Shift+Tab', DOCUMENT),
  nextTab: binding('commands.nextTab', 'Ctrl+Tab', DOCUMENT),
  minimize: binding('commands.minimize'),
  maximize: binding('commands.maximize'),
  fullscreen: binding('commands.fullscreen', 'F11'),
  zoomIn: binding('commands.zoomIn', 'Ctrl++'),
  zoomOut: binding('commands.zoomOut', 'Ctrl+-'),
  zoomReset: binding('commands.zoomReset', 'Ctrl+0'),
  preferences: binding('commands.preferences', 'Ctrl+,'),
  guide: binding('commands.guide'),
  scriptHelp: binding('commands.scriptHelp','Shift+F1'),
  official: binding('commands.official'),
  about: binding('commands.about'),
  find: binding('commands.find', 'Ctrl+F', DOCUMENT),
  replace: binding('commands.replace', 'Ctrl+H', DOCUMENT),
  wrap: binding('commands.wrap', '', DOCUMENT),
  format: binding('commands.format', 'Shift+Alt+F', DOCUMENT),
  palette: binding('commands.palette', 'F1', DOCUMENT),
  undo: binding('commands.undo', 'Ctrl+Z', GLOBAL, true),
  redo: binding('commands.redo', 'Ctrl+Y', GLOBAL, true),
  cut: binding('commands.cut', 'Ctrl+X', GLOBAL, true),
  copy: binding('commands.copy', 'Ctrl+C', GLOBAL, true),
  paste: binding('commands.paste', 'Ctrl+V', GLOBAL, true),
  selectAll: binding('commands.selectAll', 'Ctrl+A', GLOBAL, true),
  quit: binding('commands.quit', 'Alt+F4', GLOBAL, true),
  focusMenu: binding('commands.focusMenu', 'F10', GLOBAL, true),
} as const;
export type Command = keyof typeof commands;
const ids = Object.keys(commands) as Command[];
const groups: { id: string; label: string; icon: IconName; ids: Command[] }[] = [
  { id: 'global', get label() { return t('shortcuts.application'); }, icon: 'settings', ids: ['preferences','guide','scriptHelp','official','about','minimize','maximize','fullscreen','zoomIn','zoomOut','zoomReset'] },
  { id: 'files', get label() { return t('shortcuts.files'); }, icon: 'file', ids: ['createHome','create','open','import','search','list','grid','newFile','moreResources','filter','save','saveFile','saveAs','reload','closeTab','close','closeEmpty'] },
  { id: 'project', get label() { return t('shortcuts.project'); }, icon: 'folder', ids: ['edit','localize','native','refresh','reveal','favorite','copyContext','export','runGame','deployGame','stopGame'] },
  { id: 'panels', get label() { return t('shortcuts.workbench'); }, icon: 'panel', ids: ['primaryPanel','inspector','console','reset','prevTab','nextTab'] },
  { id: 'text', get label() { return t('shortcuts.code'); }, icon: 'code', ids: ['find','replace','wrap','format','palette'] },
  { id: 'fixed', get label() { return t('shortcuts.reserved'); }, icon: 'command', ids: ['undo','redo','cut','copy','paste','selectAll','quit','focusMenu'] },
];

type Overrides = Partial<Record<Command, string>>;
const storage = 'modlattice.shortcuts';
const overrides = ref<Overrides>({});
export const shortcutError = ref(false);

export function shortcutFor(id: Command) {
  return overrides.value[id] ?? commands[id].initial;
}
export const shortcutSections = computed<SettingSection[]>(() => groups.map(group => ({
  ...group,
  fields: group.ids.map(id => ({
    id, label: commands[id].label, keywords: shortcutFor(id) + ' ' + commands[id].initial,
    modified: shortcutFor(id) !== commands[id].initial,
  })),
})));
export const customized = computed(() => Object.keys(overrides.value).length > 0);

export function chordOf(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || event.getModifierState?.('AltGraph')) return '';
  const key = event.key;
  if (['Control','Shift','Alt','Meta','Dead','Process','Unidentified'].includes(key)) return '';
  const ctrl = event.ctrlKey || event.metaKey;
  if (ctrl && !event.altKey && (key === '=' || key === '+')) return 'Ctrl++';
  // Use the physical digit for Shift+number on layouts that emit a symbol.
  const main = /^Digit\d$/.test(event.code) ? event.code.slice(5) : key.length === 1 ? key.toUpperCase() : key;
  return (ctrl ? 'Ctrl+' : '') + (event.shiftKey ? 'Shift+' : '') + (event.altKey ? 'Alt+' : '') + main;
}

const reserved = new Set(['Ctrl+K', 'Ctrl+Shift+Z', 'Ctrl+Shift+Escape', 'Ctrl+Alt+Delete',
  'Ctrl+Shift+I', 'Ctrl+Shift+J', 'Ctrl+Shift+C', 'Ctrl+R', 'Ctrl+Shift+R', 'Ctrl+F4', 'F2', 'F12',
  'Shift+F10', 'Alt+Tab', 'Alt+Space', 'Alt+Escape', 'Ctrl+Escape', 'Ctrl+Shift+P',
  ...ids.filter(id => commands[id].fixed).map(id => commands[id].initial)]);
function invalidChord(chord: string) {
  if (reserved.has(chord) || /^Alt\+/.test(chord)) return msg('shortcuts.reservedChord');
  if (!/^(?:Ctrl\+(?:Shift\+)?(?:[A-Z0-9,.\-+]|Tab|F(?:[1-9]|1[0-2]))|Shift\+Alt\+[A-Z]|(?:Shift\+)?F(?:[1-9]|1[0-2]))$/.test(chord)) {
    return msg('shortcuts.invalidChord');
  }
  return '';
}
export function conflict(id: Command, chord: string, values: Overrides = overrides.value) {
  if (!chord) return '';
  const invalid = invalidChord(chord);
  if (invalid) return invalid;
  const other = ids.find(key => key !== id && (commands[key].scope & commands[id].scope)
    && (values[key] ?? commands[key].initial) === chord);
  return other ? msg('shortcuts.conflict', { chord, name: msg(commands[other].labelKey) }) : '';
}
function commit(next: Overrides) {
  overrides.value = next;
  try {
    localStorage.setItem(storage, JSON.stringify(next));
    shortcutError.value = false;
  } catch { shortcutError.value = true; }
}
export function assign(id: Command, chord: string) {
  if (commands[id].fixed) return msg('shortcuts.fixed');
  const error = conflict(id, chord);
  if (error) return error;
  const next = { ...overrides.value };
  if (commands[id].initial === chord) delete next[id];
  else next[id] = chord;
  commit(next);
  return '';
}
export function resetShortcuts() { commit({}); }

try {
  const saved = JSON.parse(localStorage.getItem(storage) ?? '{}');
  const next: Overrides = {};
  for (const id of ids) {
    const chord = saved?.[id];
    if (!commands[id].fixed && typeof chord === 'string' && chord !== commands[id].initial && chord && !invalidChord(chord)) {
      next[id] = chord;
    }
  }
  // Validate as one set so a key released by another command survives a restart.
  if (ids.every(id => !next[id] || !conflict(id, next[id]!, next))) overrides.value = next;
} catch { /* Invalid profiles start with default bindings. */ }
