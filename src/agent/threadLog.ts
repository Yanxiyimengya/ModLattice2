import { computed, ref, shallowRef, type Ref } from 'vue';
import type { Message, Thread } from '../../electron/agent/protocol';

// The transcript is a bidirectional window. The host has the full encrypted
// log; no page offsets or accumulated DOM measurements are needed here.
export const windowSize = 32;
export function useThreadLog(session: string, thread: Ref<string>, error: Ref<string>) {
  const messages = shallowRef<Message[]>([]);
  const older = ref(false), newer = ref(false), loading = ref(false), paging = ref(false);
  const pinned = ref(true);
  const threads = shallowRef<Thread[]>([]);
  const current = computed(() => threads.value.find(t => t.thread === thread.value));
  let epoch = 0;

  function clear() {
    epoch++;
    messages.value = [];
    loading.value = paging.value = older.value = newer.value = false;
    pinned.value = true;
  }
  async function load(direction: 'latest' | 'older' | 'newer' = 'latest', anchor?: () => (() => void) | undefined) {
    const latest = direction === 'latest';
    if (latest) {
      epoch++;
      paging.value = false;
      loading.value = true;
      pinned.value = true;
    } else {
      if (loading.value || paging.value || !(direction === 'older' ? older.value : newer.value)) return;
      paging.value = true;
    }
    const generation = epoch, id = thread.value;
    try {
      const result = await window.desktop.agent({
        type: 'history', session, thread: id,
        before: direction === 'older' ? messages.value[0]?.seq : undefined,
        after: direction === 'newer' ? messages.value.at(-1)?.seq : undefined,
      });
      if (generation !== epoch || thread.value !== id) return;
      if (!result.messages) { error.value = result.error ?? 'failed'; return; }
      if (latest) {
        messages.value = result.messages;
        older.value = !!result.older;
        newer.value = false;
        return;
      }
      const restore = anchor?.();
      if (!restore) return;
      const rows = messages.value;
      const page = result.messages.filter(m => !rows.some(r => r.id === m.id));
      if (direction === 'older') {
        older.value = !!result.older;
        newer.value ||= page.length + rows.length > windowSize;
        messages.value = [...page, ...rows].slice(0, windowSize);
      } else {
        newer.value = !!result.newer;
        older.value ||= page.length + rows.length > windowSize;
        messages.value = [...rows, ...page].slice(-windowSize);
      }
      restore();
    } catch {
      if (generation === epoch) error.value = 'failed';
    } finally {
      if (generation === epoch) loading.value = paging.value = false;
    }
  }
  function finish(m: Message) {
    const previous = threads.value.find(t => t.thread === m.thread);
    const preview = m.goal.slice(0, 240).replace(/\s+/g, ' ').trim();
    threads.value = [{
      thread: m.thread, title: previous?.title ?? preview, preview, profile: m.profile, mode: m.mode,
      at: Date.now(), status: m.report.status,
    }, ...threads.value.filter(t => t !== previous)];
    if (thread.value !== m.thread) return;
    if (loading.value) { void load(); return; }
    const rows = messages.value;
    if (rows.some(row => row.id === m.id)) {
      messages.value = rows.map(row => row.id === m.id ? m : row);
    } else if (!newer.value && (!rows.length || rows.at(-1)!.seq < m.seq)) {
      // Never discard a visible anchor just because a background reply arrived.
      if (rows.length >= windowSize && !pinned.value) { newer.value = true; return; }
      older.value ||= rows.length >= windowSize;
      messages.value = [...rows, m].slice(-windowSize);
    }
  }
  return { messages, threads, current, loading, paging, pinned, older, newer, load, clear, finish };
}
