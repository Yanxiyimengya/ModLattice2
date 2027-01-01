import { shallowRef, watch } from 'vue';

/** Local to the Electron profile. Preferences never enter projects or exports. */
export function savedIds(name: string, initial: string[] = []): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem('modlattice.' + name) ?? 'null');
    if (Array.isArray(saved)) return saved.filter(id => typeof id === 'string');
  } catch { /* Ignore malformed preferences. */ }
  return initial;
}
export function personalIds(name: string, initial: string[] = []) {
  const key = 'modlattice.' + name;
  const ids = shallowRef<string[]>(savedIds(name, initial));
  watch(ids, value => {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Session only. */ }
  }, { flush: 'sync' });
  return ids;
}

/** Inspectors are keyed by document. A new group starts open, even after a refresh. */
export function inspectorFolds(scope: string) {
  const ids = personalIds('inspector.folded.' + scope);
  const has = (id: string) => ids.value.includes(id);
  function set(id: string, folded: boolean) {
    if (has(id) === folded) return;
    ids.value = folded ? [...ids.value, id] : ids.value.filter(key => key !== id);
  }
  return { has, set };
}
