import { t } from '../../electron/i18n';
import { computed, onBeforeUnmount, ref, watch, type ComputedRef } from 'vue';
import type { Section } from '../../electron/platforms/bedrock/bedrock';
import { restoreDockLayout, type DockGroup, type DockLayout, type DockNode, type DockTab } from 'lattice-ui';

const panels = [
  { id: 'editor', get label() { return t('menu.editor'); } },
  { id: 'inspector', get label() { return t('commands.inspector'); } }, { id: 'agent', get label() { return t('agent.title'); } }, { id: 'problems', get label() { return t('workbench.problems'); } }, { id: 'output', get label() { return t('workbench.output'); } },
] as const satisfies readonly DockTab[];
type Panel = 'resources' | 'uiScene' | typeof panels[number]['id'];
export type Tool = 'resources' | 'inspector' | 'agent' | 'console';
export interface EditorState {
  project: import('./projectActions').ProjectActions;
  game?: ReturnType<typeof import('../runtime/useRuntime').useRuntime>['controls']['value'];
  projectDirty: boolean;
  projectSaving: boolean;
  filename?: string;
  sections: Section[];
  resourceOnly: boolean;
  multipleTabs: boolean;
  visual: boolean;
  pixels?: boolean;
  text: boolean;
  dirty: boolean;
  saving: boolean;
  undo: boolean;
  redo: boolean;
  wrap: boolean;
  tools: Record<Tool, boolean>;
}

const group = (id: Panel, ...tabs: Panel[]): DockGroup => ({
  id: 'pane-' + id + '-' + crypto.randomUUID(), kind: 'group', tabs: [id, ...tabs], active: id,
});
const split = (direction: 'horizontal' | 'vertical', ratio: number, start: DockNode, end: DockNode): DockNode =>
  ({ kind: 'split', id: 'split-' + crypto.randomUUID(), direction, ratio, start, end });
function defaults(sections: Section[],scene=false,pixels=false,modeling=false): DockLayout {
  const editor = group('editor');
  const center = pixels||modeling ? editor : split('vertical', 76, editor, group('problems', 'output'));
  const right = split('horizontal', modeling?70:67, center, group('inspector', 'agent'));
  const left=scene?split('vertical',55,group('uiScene'),group('resources')):group('resources');
  return { version: 1, activeGroup: editor.id, root: sections.length ? split('horizontal', modeling?17:20, left, right) : right };
}

function groups(node: DockNode): DockGroup[] {
  return node.kind === 'group' ? [node] : [...groups(node.start), ...groups(node.end)];
}
function remove(node: DockNode, ids: string[]): DockNode | undefined {
  if (node.kind === 'group') {
    const tabs = node.tabs.filter(t => !ids.includes(t));
    return tabs.length ? { ...node, tabs, active: tabs.includes(node.active) ? node.active : tabs[0] } : undefined;
  }
  const start = remove(node.start, ids);
  const end = remove(node.end, ids);
  return start && end ? { ...node, start, end } : start ?? end;
}

export function useLayout(sections: ComputedRef<Section[]>,scene:ComputedRef<boolean>=computed(()=>false),
  structure:ComputedRef<boolean>=computed(()=>false),pixels:ComputedRef<boolean>=computed(()=>false),
  modeling:ComputedRef<boolean>=computed(()=>false)) {
  const baseKey=computed(()=>'modlattice.workbench.v2.'+sections.value.join('-'));
  const key = computed(() => baseKey.value+(pixels.value?'.pixels':modeling.value?'.modeling':scene.value?'.ui-design':structure.value?'.structure':''));
  const initial=()=>defaults(sections.value,scene.value,pixels.value,modeling.value);
  const available = computed(() => [
    ...(scene.value?[{id:'uiScene',label:t('ui.scene')}]:[]),
    ...(sections.value.length ? [{ id: 'resources', label: sections.value.includes('world') ? t('kind.world') : t('commands.primaryPanel') }] : []), ...panels,
  ]);
  function restore() {
    try {
      const saved=localStorage.getItem(key.value);
      const raw=saved??(structure.value?localStorage.getItem(baseKey.value):null);
      if (raw) {
        const { tabs, layout, agentAware } = JSON.parse(raw);
        if (Array.isArray(tabs) && tabs.includes('editor') && (!scene.value||tabs.includes('uiScene')) && tabs.includes('output') === tabs.includes('problems')) {
          // Fold an older pair of docks into the first visible resource slot. Keep other user splits intact.
          const legacy = sections.value.filter(id => tabs.includes(id));
          const allowed = available.value.filter(tab => tabs.includes(tab.id) || (tab.id === 'resources' && legacy.length));
          const previous = legacy.length ? restoreDockLayout(JSON.stringify(layout), [
            ...allowed.filter(tab => tab.id !== 'resources'), ...legacy.map(id => ({ id, label: id })),
          ]) : undefined;
          if (previous) {
            layout.root = remove(previous.root, legacy.slice(1))!;
            const panes = groups(layout.root);
            const slot = panes.find(g => g.tabs.includes(legacy[0]))!;
            slot.tabs = slot.tabs.map(id => id === legacy[0] ? 'resources' : id);
            if (slot.active === legacy[0]) slot.active = 'resources';
            if (!panes.some(g => g.id === layout.activeGroup)) layout.activeGroup = slot.id;
          }
          // The former project-level block library moved into the scene's own dock.
          // Validate before pruning, including when it was the only tab in a group.
          if (structure.value && tabs.includes('blockLibrary')) {
            const old = restoreDockLayout(JSON.stringify(layout), [...allowed, { id: 'blockLibrary', label: '' }]);
            if (!old) return initial();
            layout.root = remove(old.root, ['blockLibrary'])!;
            const panes = groups(layout.root);
            if (!panes.some(g => g.id === old.activeGroup)) layout.activeGroup = panes.find(g => g.tabs.includes('editor'))!.id;
          }
          const restored = restoreDockLayout(JSON.stringify(layout), allowed);
          if (restored) {
            // Preserve every split and active tab in pre-Agent preferences.
            const pane = groups(restored.root).find(g => g.tabs.includes('inspector'));
            if (pane && !tabs.includes('agent') && !agentAware) pane.tabs = [...pane.tabs, 'agent'];
            return restored;
          }
        }
      }
    } catch { /* Ignore corrupt or unavailable personal preferences. */ }
    return initial();
  }
  const layout = ref(restore());
  watch(key, (_,old) => { persist(old);layout.value = restore(); });
  const visible = computed(() => new Set(groups(layout.value.root).flatMap(group => group.tabs)));
  const tabs = computed(() => available.value.filter(tab => visible.value.has(tab.id)));
  const tools = computed(() => ({
    resources: visible.value.has('resources'),
    inspector: visible.value.has('inspector'), agent: visible.value.has('agent'), console: visible.value.has('output'),
  }));

  function toggle(tool: Tool) {
    if (tool === 'resources' && !sections.value.length) return;
    const old = layout.value.root;
    if (tools.value[tool]) {
      const root = remove(old, tool === 'console' ? ['output', 'problems'] : [tool])!;
      layout.value = { version: 1, root, activeGroup: groups(root).find(g => g.tabs.includes('editor'))!.id };
      return;
    }
    if (tool === 'inspector' || tool === 'agent') {
      const mate = groups(old).find(g => g.tabs.includes(tool === 'agent' ? 'inspector' : 'agent'));
      if (mate) {
        mate.tabs = [...mate.tabs, tool];
        mate.active = tool;
        layout.value.activeGroup = mate.id;
        return;
      }
    }
    const pane = tool === 'console' ? group('problems', 'output') : group(tool);
    const root = tool === 'resources' ? split('horizontal', 20, pane, old)
      : split(tool === 'console' ? 'vertical' : 'horizontal', tool === 'agent' ? 73 : 76, old, pane);
    layout.value = { version: 1, activeGroup: pane.id, root };
  }
  function show(panel: Panel) {
    if (!visible.value.has(panel) && panel !== 'editor' && panel !== 'uiScene') {
      toggle(panel === 'problems' || panel === 'output' ? 'console' : panel);
    }
    const group = groups(layout.value.root).find(g => g.tabs.includes(panel));
    if (!group) return;
    group.active = panel;
    layout.value.activeGroup = group.id;
  }

  let timer: number;
  function persist(storageKey:string=key.value) {
    clearTimeout(timer);
    try {
      if (sections.value.length) localStorage.setItem(storageKey, JSON.stringify({ agentAware: true, tabs: [...visible.value], layout: layout.value }));
    } catch { /* Editing remains available without persistent preferences. */ }
  }
  watch(layout, () => { clearTimeout(timer); timer = window.setTimeout(persist, 250); }, { deep: true });
  const save=()=>persist();
  window.addEventListener('pagehide', save);
  onBeforeUnmount(() => { window.removeEventListener('pagehide', save); save(); });
  return { layout, tabs, tools, toggle, show, reset: () => { layout.value=initial(); } };
}
