import { computed, shallowReactive, shallowRef, watch } from 'vue';
import { display, locale } from '../../electron/i18n';
import type { LogEntry } from './consoleMessages';

function indexRows() {
  return { list: shallowReactive<LogEntry[]>([]), positions: new Map<string, number>() };
}

// Keep the live prefix separate from the replaceable diagnostic snapshot.
// Appending a game issue never moves or scans the static index.
export function useLogView(stream: () => readonly LogEntry[], follow: boolean, currentRun: () => string,
  snapshot?: () => readonly LogEntry[], currentTarget?: () => string | undefined) {
  const filters = shallowReactive({ query: '', level: '', origin: '' });
  const matches = computed(() => {
    const { level, origin } = filters;
    const query = filters.query.trim().toLowerCase();
    const run = origin === 'game' ? currentRun() : origin.startsWith('run:') ? origin.slice(4) : '';
    const target = !origin ? currentTarget?.() : undefined;
    const lang = query ? locale() : undefined;
    return (row: LogEntry) => {
      if (run && row.game?.run !== run) return false;
      if (target && row.game && row.game.target !== target) return false;
      if (origin === 'editor' && row.game) return false;
      if (level && (row.game?.verbose ? 'verbose' : row.level) !== level) return false;
      return !query || [display(row.message, lang), row.path, row.source, row.game?.file, row.location]
        .some(s => s?.toLowerCase().includes(query));
    };
  });
  function indexed(source: () => readonly LogEntry[]) {
    const result = shallowRef(indexRows());
    watch([source, () => source().length, matches], ([rows, size, match], [old, length = 0, before]) => {
      const append = rows === old && size >= length && before === match;
      const index = append ? result.value : indexRows();
      for (let i = append ? length : 0; i < size; i++) {
        const row = rows[i];
        if (!match(row)) continue;
        index.positions.set(row.id, index.list.length);
        index.list.push(row);
      }
      result.value = index;
    }, { immediate: true });
    return result;
  }
  const live = indexed(stream);
  const fixed = computed(snapshot ?? (() => []));
  const diagnostics = indexed(() => fixed.value);
  const length = () => live.value.list.length + diagnostics.value.list.length;
  function at(index: number): LogEntry | undefined {
    const list = live.value.list;
    return index < list.length ? list[index] : diagnostics.value.list[index - list.length];
  }
  function position(id: string) {
    const first = live.value.positions.get(id);
    if (first !== undefined) return first;
    const second = diagnostics.value.positions.get(id);
    return second === undefined ? -1 : live.value.list.length + second;
  }

  const state = shallowReactive({
    cursor: '', anchor: '', selected: new Set<string>(), offset: 0, atEnd: follow,
    expanded: shallowReactive(new Map<string, number>()),
  });
  // Filter changes, clearing and replacement can invalidate IDs. Appends cannot.
  watch([live, diagnostics], () => {
    state.selected = new Set([...state.selected].filter(id => position(id) >= 0));
    if (position(state.cursor) < 0) state.cursor = state.selected.values().next().value ?? '';
    if (position(state.anchor) < 0) state.anchor = state.cursor;
    for (const id of state.expanded.keys()) if (position(id) < 0) state.expanded.delete(id);
    if (!length()) { state.offset = 0; state.atEnd = follow; }
  });

  function clear() {
    state.selected = new Set();
    state.cursor = state.anchor = '';
  }
  function select(index: number, extend = false, additive = false) {
    const id = at(index)?.id;
    if (!id) return;
    const next = additive ? new Set(state.selected) : new Set<string>();
    if (extend) {
      const start = Math.max(0, position(state.anchor || state.cursor));
      state.anchor = at(start)!.id;
      for (let i = Math.min(start, index); i <= Math.max(start, index); i++) next.add(at(i)!.id);
    } else {
      state.anchor = id;
      if (!next.delete(id)) next.add(id);
    }
    state.cursor = id;
    state.selected = next;
  }

  function selectAll() {
    if (!length()) return;
    state.selected = new Set([...live.value.positions.keys(), ...diagnostics.value.positions.keys()]);
    state.cursor ||= at(0)!.id;
    state.anchor = state.cursor;
  }

  function text(originals = false) {
    const selected = [...state.selected].map(position).filter(i => i >= 0).sort((a, b) => a - b).map(i => at(i)!);
    if (!originals) return selected.map(row => display(row.message)).join('\n');
    // Restore arrival order across interleaved groups. Game records already
    // carry their exact wire header. Editor timestamps are stored separately.
    const events = selected.flatMap(row => (row.records ?? []).map(record => ({
      order: record.order, prefix: !(row.game?.stream ?? row.game?.file) && record.time ? '[' + record.time + '] ' : '',
      message: record.raw, timed: !!record.time,
    })));
    events.sort((a, b) => Number(b.timed) - Number(a.timed) || a.order - b.order);
    return events.map(event => event.prefix + display(event.message)).join('\n');
  }

  return { at, length, position, filters, follow, state, select, selectAll, clear, text, cursorIndex: () => position(state.cursor) };
}

export type LogView = ReturnType<typeof useLogView>;

export const rowHeight = 24;

// Only expanded rows contribute extra height. Prefix sums keep the track
// sparse, so a burst of new collapsed rows requires no height index rebuild.
export function rowLayout(view: LogView) {
  const extras = [...view.state.expanded].map(([id, height]) => ({ index: view.position(id), height }))
    .filter(item => item.index >= 0).sort((a,b) => a.index - b.index);
  let sum = 0;
  for (const item of extras) item.height = sum += item.height;
  function top(index: number) {
    let low = 0, high = extras.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (extras[mid].index < index) low = mid + 1;
      else high = mid;
    }
    return index * rowHeight + (low ? extras[low - 1].height : 0);
  }
  function indexAt(offset: number) {
    let low = 0, high = Math.max(0, view.length() - 1);
    if (!extras.length) return Math.min(high, Math.max(0, Math.floor(offset / rowHeight)));
    while (low < high) {
      const mid = (low + high + 1) >>> 1;
      if (top(mid) <= offset) low = mid;
      else high = mid - 1;
    }
    return low;
  }
  return { top, indexAt };
}
