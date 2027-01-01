import { computed, ref, shallowRef, watch, type Ref } from 'vue';
import { recentId, type Project } from './projects';

type Modifiers = Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>;

export function useRecentSelection(visible: Ref<Project[]>) {
  const rows = computed(() => visible.value.map(project => ({ id: recentId(project.path), project })));
  const selected = shallowRef(new Set<string>());
  const focused = ref<string>();
  let anchor: string | undefined;

  // Always derive command targets from the current view, including after a filter or refresh.
  const targets = computed(() => rows.value.filter(row => selected.value.has(row.id)).map(row => row.project));
  watch(rows, items => {
    const valid = new Set(items.map(row => row.id));
    selected.value = new Set([...selected.value].filter(id => valid.has(id)));
    if (focused.value && !valid.has(focused.value)) focused.value = selected.value.values().next().value;
    if (anchor && !valid.has(anchor)) anchor = focused.value;
  });

  function choose(id: string, modifiers?: Modifiers) {
    const add = modifiers?.ctrlKey || modifiers?.metaKey;
    const next = add ? new Set(selected.value) : new Set<string>();
    if (modifiers?.shiftKey) {
      anchor ??= focused.value ?? id;
      const start = rows.value.findIndex(row => row.id === anchor);
      const end = rows.value.findIndex(row => row.id === id);
      if (start < 0 || end < 0) return;
      for (let i = Math.min(start, end); i <= Math.max(start, end); i++) next.add(rows.value[i].id);
    } else {
      anchor = id;
      if (next.has(id)) next.delete(id);
      else next.add(id);
    }
    focused.value = id;
    selected.value = next;
  }

  function selectAll() {
    selected.value = new Set(rows.value.map(row => row.id));
    focused.value ??= rows.value[0]?.id;
    anchor = focused.value;
  }

  function clear() {
    selected.value = new Set();
    focused.value = anchor = undefined;
  }

  return { rows, selected, targets, focused, choose, selectAll, clear };
}
