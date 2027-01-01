<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { LButton, LTooltip } from 'lattice-ui';
import { t } from '../../electron/i18n';
import type { Agent } from './useAgent';
import type { Message } from '../../electron/agent/protocol';
import MessageRow from './MessageRow.vue';
import { windowSize } from './threadLog';

const { agent: a } = defineProps<{ agent: Agent }>();
const emit = defineEmits<{ draft: [value: string] }>();
const log = a.log;
const viewport = ref<HTMLElement>(), content = ref<HTMLElement>();
const rows = computed(() => {
  const list: { key: string; message?: Message }[] = [];
  let inPlace = false;
  for (const m of log.messages) {
    if (a.running && a.live.id === m.id) {
      list.push({ key: a.live.key });
      inPlace = true;
    } else list.push({ key: a.rowKey(m), message: m });
  }
  if (a.running && !inPlace && !log.newer) list.push({ key: a.live.key });
  return list;
});

let restoring = false, lastFollowTop = -1;
function follow() {
  const el = viewport.value;
  if (!el?.clientHeight || !log.pinned || log.newer || restoring) return;
  el.scrollTop = el.scrollHeight;
  lastFollowTop = el.scrollTop;
  if (log.older && el.scrollHeight <= el.clientHeight && log.messages.length < windowSize)
    void log.load('older', () => () => void nextTick(follow));
}
async function latest() {
  if (log.newer) await log.load();
  log.pinned = true;
  await nextTick();
  follow();
}
function scroll() {
  const el = viewport.value;
  if (!el?.clientHeight || restoring || log.loading) return;
  const distance = () => el.scrollHeight - el.clientHeight - el.scrollTop;
  // Delayed math, images or a new delta can resize the transcript between a
  // follow() write and its scroll event. Only reader movement should unpin.
  if (log.pinned && !log.newer && el.scrollTop === lastFollowTop && distance() >= 56) {
    follow();
    return;
  }
  log.pinned = !log.newer && distance() < 56;
  if (log.paging) return;
  const up = log.older && el.scrollTop < 160;
  if (!up && !(log.newer && distance() < 160)) return;
  void log.load(up ? 'older' : 'newer', () => {
    // Measure immediately before applying the page, after IPC. Reuse the same
    // keyed row even if the opposite edge is evicted in this very update.
    if (el !== viewport.value || !el.clientHeight || (up ? el.scrollTop : distance()) >= 180) return;
    const top = el.getBoundingClientRect().top;
    const row = Array.from(el.querySelectorAll('article[data-seq]')).find(r => r.getBoundingClientRect().bottom > top);
    if (!row) return;
    const y = row.getBoundingClientRect().top;
    restoring = true;
    log.pinned = false;
    return () => void nextTick(() => {
      if (row.isConnected) el.scrollTop += row.getBoundingClientRect().top - y;
      restoring = false;
    });
  });
}
const observer = new ResizeObserver(follow);
onMounted(() => {
  observer.observe(viewport.value!);
  observer.observe(content.value!);
  follow();
});
watch(() => log.loading, () => { void nextTick(follow); });
onBeforeUnmount(() => observer.disconnect());
</script>

<template>
  <div class="chat-log">
    <div ref="viewport" class="conversation" role="log" :aria-busy="log.loading || log.paging" @scroll.passive="scroll">
      <div ref="content" class="timeline">
        <div v-if="!log.loading && !rows.length && !a.error" class="welcome" :data-welcome-mode="a.mode">
          <div class="welcome-emblem" aria-hidden="true">
            <svg viewBox="0 0 56 56" width="52" height="52" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round" stroke-linecap="round">
              <g class="voxel-base-left">
                <path d="M8 25 18.5 19.2 29 25v12L18.5 42.8 8 37z" fill="var(--l-surface)" />
                <path d="M8 25l10.5 5.8L29 25M18.5 30.8V42.8" />
                <path d="M8 25 18.5 19.2 29 25l-10.5 5.8z" fill="currentColor" fill-opacity=".11" stroke="none" />
              </g>
              <g class="voxel-base-right" opacity=".62">
                <path d="m29 25 9.5-5.3L48 25v12l-9.5 5.8-9.5-5.8" fill="var(--l-surface)" />
                <path d="m29 25 9.5 5.8L48 25M38.5 30.8V42.8" />
              </g>
              <g class="voxel-crown">
                <path fill="var(--l-surface)" d="M17.5 13.5 28 7.8l10.5 5.7v11.8L28 31l-10.5-5.7z" />
                <path d="M17.5 13.5 28 7.8l10.5 5.7L28 19.2z" fill="currentColor" fill-opacity=".24" stroke="none" />
                <path d="m17.5 13.5 10.5 5.7 10.5-5.7M28 19.2V31" />
              </g>
            </svg>
          </div>
        </div>
        <MessageRow v-for="row in rows" :key="row.key" :token="row.key" :agent="a" :message="row.message" @draft="emit('draft', $event)" />
      </div>
    </div>
    <LTooltip v-if="!log.pinned && !log.loading" class="latest-float" :text="t('agent.latest')">
      <LButton data-latest icon="chevronDown" :icon-only="!(a.running && a.review)"
        :label="t('agent.latest')" @click="latest">
        <template v-if="a.running && a.review">{{ t('agent.waiting') }}</template>
      </LButton>
    </LTooltip>
  </div>
</template>
