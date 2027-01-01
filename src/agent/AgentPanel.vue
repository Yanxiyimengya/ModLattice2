<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { LButton, LIcon, LInput, LMenu, LTooltip, type IconName, type MenuItem } from 'lattice-ui';
import { t, locale } from '../../electron/i18n';
import { icons } from '../editor/libraryTree';
import type { Kind } from '../../electron/platforms/bedrock/compatibility/resources';
import { label } from './labels';
import type { Agent } from './useAgent';
import type { Attachment } from '../../electron/agent/protocol';
import ModelPicker from './ModelPicker.vue';
import AccessPicker from './AccessPicker.vue';
import { picked, preview } from './Attachments';
import { textTypes } from '../../electron/platforms/bedrock/agent/content';
import { planCommand } from '../../electron/agent/composer';
import VoiceWave from './VoiceWave.vue';
import { useComposerDynamics, useInputInk } from './inputInk';
import { useSessionMotion } from './sessionMotion';
// Keep the transcript with the dock. A later build may replace lazy chunks
// before this window opens its first chat, including the approval controls.
import ChatLog from './ChatLog.vue';
import './panel.css';

const { agent: a, active } = defineProps<{ agent: Agent; active: boolean }>();
const panelEl = ref<HTMLElement>(),
  ghostHost = ref<HTMLElement>(),
  boxEl = ref<HTMLElement>(),
  fieldWrap = ref<HTMLElement>(),
  sparkHost = ref<HTMLElement>(),
  area = ref<HTMLTextAreaElement>(),
  file = ref<HTMLInputElement>(),
  query = ref(''),
  image = ref(''),
  confirm = ref(''),
  mountedReady = ref(false);

const { forgetWithMotion } = useSessionMotion(panelEl, ghostHost, {
  history: () => a.history,
  thread: () => a.thread,
  active: () => active,
  ready: () => a.ready,
});

const threads = computed(() => {
  const q = query.value.trim().toLowerCase();
  return a.threads.filter(m => !q || (m.title + ' ' + m.preview).toLowerCase().includes(q));
});
const title = computed(() => a.threads.find(t => t.thread === a.thread)?.title ?? t('agent.new'));
const lines = computed(() => {
  const selection = a.linked?.selection;
  if (!selection) return '';
  const { firstLine, lastLine } = selection;
  return t('agent.lines', { range: firstLine === lastLine ? firstLine : firstLine + '–' + lastLine });
});
const linkedIcon = computed<IconName>(() => {
  const kind = a.linked?.kind as Kind | undefined;
  return (kind && icons[kind]) || 'link';
});
const referenceTitle = computed(() => {
  const r = a.linked;
  if (!r) return '';
  return [t('agent.auto'), r.path, [r.kind, r.id].filter(Boolean).join(', '),
    r.kind === 'texture' ? t('agent.projectPng') : a.model?.vision && a.thumbnail ? t('agent.visual') : ''].filter(Boolean).join('\n');
});
const modes = ['ask', 'react'] as const;
const commandIndex = ref(0), hidden = ref(false), menu = ref<HTMLDivElement>();
const prompt = computed(() => t(a.mode === 'ask' ? 'agent.askPrompt' : 'agent.reactPrompt'));
function togglePlan() {
  draft(a.command.plan ? a.command.goal : planCommand + ' ' + a.draft.trimStart());
  void nextTick(() => area.value?.setSelectionRange(a.draft.length, a.draft.length));
}
function commandIcon(cmd: string): IconName {
  if (cmd.startsWith('/plan')) return 'list';
  if (/^\/(script|molang|run-command)/.test(cmd)) return 'code';
  if (/^\/(find|grep|search|files|list)/.test(cmd)) return 'search';
  if (/-(save|export)/.test(cmd)) return 'save';
  if (/^\/(check|project-validate|compatibility)/.test(cmd)) return 'check';
  if (cmd.startsWith('/texture')) return 'color';
  if (/^\/(references|dependencies|external-audit|web-fetch)/.test(cmd)) return 'link';
  if (cmd.startsWith('/translation')) return 'text';
  if (cmd.startsWith('/diff')) return 'sliders';
  return 'layers';
}
const attach = computed<MenuItem[]>(() => [
  ...(a.resource && !a.linked ? [{ id: 'restore', label: t('agent.restore'), icon: 'link' as const }] : []),
  { id: 'file', label: t('agent.file'), icon: 'file' },
  { id: 'folder', label: t('agent.auditFolder'), icon: 'folder', disabled:a.permission==='readOnly' },
  { id: 'delegate', label:t('agent.delegate'), icon:'search', disabled:!a.model || a.draft.startsWith('/') },
  {
    id: 'doc',
    label: t('agent.attachDoc'),
    icon: 'code',
    disabled: !a.current?.model || a.current.readOnly || !textTypes.test(a.current.path),
  },
  {
    id: 'preview',
    label: t('agent.preview'),
    icon: 'eye',
    disabled: !a.thumbnail && !a.context().image && !document.querySelector('[data-panel="editor"] .preview canvas'),
  },
]);
const shortcuts = computed(() =>
  [
    [planCommand + ' ', 'planOnce'],
    ['/project', 'project'],
    ...(a.permission!=='readOnly'?a.info?.servers?.flatMap(s=>s.tools.filter(t=>t.enabled)
      .map(t=>['/mcp '+s.name+'/'+t.name+' ','mcp']))??[]:[]),
    ['/workspace', 'workspaceStatus'],
    ['/document', 'documentInspect'],
    ['/references', 'references'],
    ['/dependencies', 'dependencies'],
    ['/find ', 'searchFiles'],
    ['/files ', 'files'],
    ['/grep ', 'grepText'],
    ['/read-file ', 'readFile'],
    ['/diff ', 'diffText'],
    ...(a.info?.referenceFolder && a.permission!=='readOnly'?[['/external-audit ', 'externalAudit']]:[]),
    ['/list', 'list'],
    ['/search ', 'query'],
    ['/read', 'read'],
    ['/inspect', 'inspect'],
    ['/check', 'check'],
    ['/preview 32', 'try'],
    ['/stack 32', 'change'],
    ['/item-preview ', 'previewItem'],
    ['/item-edit ', 'editItem'],
    ['/item-create ', 'createItem'],
    ['/item-save', 'saveItem'],
    ['/script-check', 'scriptCheck'],
    ['/script-api ', 'scriptApi'],
    ['/script-lsp ', 'scriptLsp'],
    ['/molang-api', 'molangApi'],
    ['/molang-check ', 'molangCheck'],
    ['/compatibility-check ', 'compatLookup'],
    ['/script-preview ', 'scriptPreview'],
    ['/script-create ', 'scriptCreate'],
    ['/script-configure ', 'scriptConfigure'],
    ['/worldgen-preview ', 'worldgenPreview'],
    ['/worldgen-edit ', 'worldgenEdit'],
    ['/block-preview ', 'blockPreview'],
    ['/block-edit ', 'blockEdit'],
    ['/document-preview ', 'documentPreview'],
    ['/document-edit ', 'documentEdit'],
    ['/document-save ', 'documentSave'],
    ['/content-preview ', 'contentPreview'],
    ['/content-create ', 'contentCreate'],
    ['/translation-preview ', 'translationPreview'],
    ['/translation-edit ', 'translationEdit'],
    ['/texture-preview ', 'atlasPreview'],
    ['/texture-register ', 'atlasRegister'],
    ['/project-validate', 'projectValidate'],
    ['/run-command ', 'runCommand'],
    ['/web-fetch ', 'webFetch'],
  ].filter(([cmd]) => !(a.permission === 'readOnly' && /^\/(stack|\w+-(command|fetch|edit|create|save|configure|register|export))/.test(cmd)))
);
const completions = computed(() =>
  !hidden.value && a.capture === 'idle' && a.draft.startsWith('/') && (!/\s/.test(a.draft)||a.draft.startsWith('/mcp '))
    ? shortcuts.value.filter(([cmd]) => cmd.startsWith(a.draft) && cmd !== a.draft && (!cmd.startsWith('/mcp ')||a.draft.startsWith('/m')))
    : []
);
const listening = computed(() => a.capture !== 'idle');
const commandMode = computed(() => a.command.plan || a.draft.trimStart().startsWith('/'));
const loadingFiles = ref(false);
const configuring = computed(() => listening.value || loadingFiles.value);
const locked = computed(() => configuring.value || a.running);
const input = computed({
  get: () => a.draft + (listening.value ? a.partial : ''),
  set: (value: string) => {
    if (!listening.value) { a.draft = value; a.error = ''; }
  },
});
const inkActive = () => active && !a.history && a.capture !== 'requesting';
// Starting a take makes the current draft the uncolored baseline.
useInputInk(area, input, inkActive);
const { syncCaretOnly, pulseSend } = useComposerDynamics(area, boxEl, sparkHost, input, inkActive);

const voiceStatus = computed(() =>
  label(a.capture === 'requesting' ? 'preparing' : a.capture === 'recording' ? 'record' : 'decode')
);
function draft(value: string) {
  if (listening.value) return;
  a.draft = value;
  area.value?.focus();
}
function fit() {
  const field = area.value;
  if (!field) return;
  field.style.height = '0px';
  const next = Math.min(140, Math.max(44, field.scrollHeight));
  field.style.height = next + 'px';
  if (fieldWrap.value) fieldWrap.value.style.height = next + 'px';
}
function sendNow() {
  if (locked.value || a.log.loading || !a.canSend) return;
  pulseSend();
  void a.execute();
}
watch(
  () => a.draft,
  () => {
    commandIndex.value = 0;
    hidden.value = false;
    void nextTick(fit);
  }
);
watch([() => a.partial, () => a.capture], async ([, state], [, prev]) => {
  await nextTick();
  fit();
  const el = area.value;
  if (!el || !active) return;
  if (state === 'requesting') el.focus();
  if (state === 'idle' && prev !== 'idle' && document.hasFocus()) {
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }
  el.scrollTop = el.scrollHeight;
});
watch([() => a.thread, () => a.history], () => {
  image.value = query.value = confirm.value = '';
  void nextTick(fit);
});
watch([() => a.linked?.path, () => a.running], () => { image.value = ''; });
onMounted(() => {
  fit();
  requestAnimationFrame(() => { mountedReady.value = true; });
});
// LDockLayout keeps sibling tabs mounted under v-show.
watch(
  () => active,
  (visible) => {
    a.docked = visible;
    if (!visible) a.stopMic();
    else void nextTick(fit);
  },
  { flush: 'sync', immediate: true }
);
onBeforeUnmount(() => a.stopMic());
function add(value: Attachment) {
  if (a.attachments.length >= 4) {
    a.error = 'too_large';
    return;
  }
  a.attachments.push(value);
  a.error = '';
  image.value = '';
  area.value?.focus();
}
async function context(id: string) {
  if (id === 'restore') { a.excluded = ''; return; }
  if (id === 'file') return file.value?.click();
  if (id==='delegate') {draft(t('agent.delegatePrompt')+a.draft);return;}
  if (id==='folder') {
    loadingFiles.value=true;
    try {await a.referenceFolder('choose');} finally {loadingFiles.value=false;}
    return;
  }
  try {
    if (id === 'doc' && a.current?.model)
      add({ name: a.current.path.split('/').at(-1)!, text: a.current.model.getValue() });
    else if (id === 'preview') {
      const owner = a.thread;
      loadingFiles.value = true;
      const value = await preview(a.context().inspected?.kind === 'model' ? a.thumbnail : a.context().image || a.thumbnail);
      if (owner === a.thread && !a.history) add(value);
    }
  } catch {
    a.error = 'not_ready';
  } finally {
    loadingFiles.value = false;
  }
}
async function files(files: File[]) {
  if (a.history || !files.length || configuring.value) return;
  const owner = a.thread;
  loadingFiles.value = true;
  try {
    if (files.length + a.attachments.length > 4) throw Error('too_large');
    const values = await Promise.all(files.map(picked));
    if (owner === a.thread && !a.history) for (const value of values) add(value);
  } catch (e) {
    if (owner === a.thread) a.error = e instanceof Error && ['too_large', 'unsupported', 'denied'].includes(e.message)
      ? e.message : 'invalid_resource';
  } finally {
    loadingFiles.value = false;
    if (file.value) file.value.value = '';
  }
}
function paste(e: ClipboardEvent) {
  if (e.clipboardData?.files.length) {
    e.preventDefault();
    void files(Array.from(e.clipboardData.files));
  }
}
function key(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return;
  const options = completions.value;
  if (options.length && !e.shiftKey) {
    if (e.key === 'Escape') { hidden.value = true; e.preventDefault(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      commandIndex.value = (commandIndex.value + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      menu.value?.children[commandIndex.value]?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (e.key === 'Tab' || (e.key === 'Enter' && !shortcuts.value.some(([cmd]) => cmd === a.draft))) {
      e.preventDefault();
      if (!e.repeat) draft(options[commandIndex.value]?.[0] ?? options[0][0]);
      return;
    }
  }
  if (e.key !== 'Enter') return;
  if (e.shiftKey && !listening.value) return; // Native newline, selection and undo.
  e.preventDefault();
  if (e.repeat || loadingFiles.value) return;
  if (listening.value) void a.finishMic(e.shiftKey ? 'newline' : 'keep');
  else sendNow();
}
function escape(e: KeyboardEvent) {
  if (listening.value && !e.isComposing && e.key === 'Escape') {
    e.preventDefault();
    a.stopMic();
  }
}
function removeThread(id: string) {
  confirm.value = '';
  void forgetWithMotion(id, (tid) => a.forget(tid));
}
function time(at: number) {
  return new Date(at).toLocaleString(locale(), {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
</script>
<template>
  <section
    ref="panelEl"
    class="ml-agent"
    :class="{ 'motion-ready': mountedReady }"
    :aria-label="t('agent.title')"
    @keydown.stop="escape"
    @drop.prevent.stop="files(Array.from($event.dataTransfer?.files ?? []))"
    @dragover.prevent.stop
  >
    <template v-if="a.ready">
      <header>
        <LTooltip v-if="!a.history && a.threads.length" :text="t('agent.back')">
          <LButton data-history variant="subtle" icon="chevronRight"
            class="back" icon-only :label="t('agent.back')" @click="a.back()" />
        </LTooltip>
        <b class="session-title" :title="a.history ? t('agent.history') : title">{{ a.history ? t('agent.history') : title }}</b>
        <LTooltip v-if="!a.history && a.background" :text="a.background.goal || (a.background.waiting ? t('agent.waiting') : t('agent.working'))">
          <LButton data-running variant="subtle" :icon="a.background.waiting ? 'alert' : 'more'" icon-only
            class="live-pill" :label="a.background.waiting ? t('agent.waiting') : t('agent.working')" @click="a.background && a.select(a.background.thread)" />
        </LTooltip>
        <div v-if="!a.history" class="mode-switch" role="group" :aria-label="t('agent.mode')"
             :style="{ '--mode-index': a.mode === 'react' ? 1 : 0 }">
          <span class="mode-indicator" aria-hidden="true" />
          <LTooltip v-for="mode of modes" :key="mode" :text="label(mode + 'Help')">
            <button type="button" :data-mode="mode" :disabled="configuring"
                    :aria-label="label(mode)" :aria-pressed="a.mode === mode" @click="a.mode = mode">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path v-if="mode === 'ask'" d="M6 3h8a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4h-4l-5 3v-3a4 4 0 0 1-3-4V7a4 4 0 0 1 4-4ZM6.5 8h7m-7 3h4" />
                <path v-else d="m10 2 7.5 4.2v7.6L10 18l-7.5-4.2V6.2zM3 6.5l7 4 7-4M10 10.5V18M6.3 4.2l7.4 4.2" />
              </svg>
              <span class="sr-only">{{ label(mode) }}</span>
            </button>
          </LTooltip>
        </div>
        <LTooltip v-if="a.history || a.log.threads.some(m=>m.thread===a.thread) || a.running"
                  :text="t(a.history?'agent.exportAllHistory':'agent.exportThreadHistory')">
          <LButton data-export-history variant="subtle" icon="save" icon-only
                   :label="t(a.history?'agent.exportAllHistory':'agent.exportThreadHistory')"
                   :disabled="a.exportingHistory"
                   @click="a.history?a.exportHistory('all'):a.exportHistory('thread',a.thread)" />
        </LTooltip>
        <LTooltip :text="t('agent.new')">
          <LButton data-new variant="subtle" icon="plus" icon-only :label="t('agent.new')" @click="a.select()" />
        </LTooltip>
        <LTooltip :text="t('agent.settings')">
          <LButton data-settings variant="subtle" icon="settings" icon-only :label="t('agent.settings')"
            :disabled="configuring" @click="a.settings()" />
        </LTooltip>
      </header>
      <div ref="ghostHost" class="stage-ghost" aria-hidden="true" inert style="display: none" />
      <small v-if="a.historyExported" role="status" data-export-history-done
             :title="a.historyExported.path">{{ t('agent.historyExportDone',{count:a.historyExported.messages}) }}</small>
      <div v-if="a.history" class="thread-list">
        <LInput v-model="query" class="thread-search" type="search" icon="search" :label="t('agent.search')" :placeholder="t('agent.search')" />
        <div v-if="a.error" class="reason" role="alert">{{ label(a.error) }}</div>
        <p v-if="!threads.length" class="empty-threads">
          <LIcon :name="query ? 'search' : 'layers'" />
          <span>{{ query ? t('agent.noChats') : t('agent.empty') }}</span>
        </p>
        <div v-for="m in threads" :key="m.thread" class="thread"
          :class="{ here: m.thread === a.thread, live: a.isRunning(m.thread) }"
          :data-thread="m.thread" @mouseleave="confirm = ''" @keydown.esc="confirm = ''">
          <button type="button" :title="m.title" @click="a.select(m.thread)">
            <span class="thread-head">
              <svg class="thread-glyph" viewBox="0 0 20 20" aria-hidden="true">
                <path v-if="m.mode === 'ask'" d="M6 3h8a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4h-4l-5 3v-3a4 4 0 0 1-3-4V7a4 4 0 0 1 4-4ZM6.5 8h7m-7 3h4" />
                <path v-else d="m10 2 7.5 4.2v7.6L10 18l-7.5-4.2V6.2zM3 6.5l7 4 7-4M10 10.5V18" />
              </svg>
              <span class="thread-name">{{ m.title }}</span>
            </span>
            <small><time>{{ time(m.at) }}</time>
              <span v-if="a.isRunning(m.thread)" class="running" data-running>
                {{ m.status === 'waiting' ? t('agent.waiting') : t('agent.working') }}
              </span>
              <span v-else-if="['draft','waiting','paused','running','uncertain'].includes(m.status)" class="running">
                {{ label(m.status === 'running' ? 'paused' : m.status) }}
              </span>
              <span v-else-if="m.preview && m.preview !== m.title" class="thread-preview">{{ m.preview }}</span>
            </small>
          </button>
          <LButton variant="subtle" :icon="confirm === m.thread ? 'check' : 'trash'" icon-only data-delete :disabled="a.isRunning(m.thread)"
            :class="{ confirming: confirm === m.thread }" :title="confirm === m.thread ? t('agent.confirm') : t('agent.delete')"
            :label="confirm === m.thread ? t('agent.confirm') : t('agent.delete')"
            @click="confirm === m.thread ? removeThread(m.thread) : (confirm = m.thread)" />
        </div>
      </div>
      <ChatLog v-else :key="a.thread" :agent="a" @draft="draft" />
      <div v-if="!a.history" class="composer" :data-capture="a.capture">
        <small v-if="a.info && !a.info.persistent">{{ t('agent.temporary') }}</small>
        <div v-if="a.error" class="reason" role="alert">{{ label(a.error) }}</div>
        <div v-if="completions.length" ref="menu" class="commands">
          <button v-for="([cmd, id], i) in completions" :key="cmd" class="suggestion" :class="{ selected: i === commandIndex }" @click="draft(cmd)">
            <LIcon :name="commandIcon(cmd)" />
            <code>{{ cmd }}</code>
            <span class="cmd-desc">{{ label(id) }}</span>
          </button>
        </div>
        <div ref="boxEl" class="box" :class="{ listening, 'command-active': commandMode, 'can-send': a.canSend && !locked }">
          <div v-if="a.linked || a.attachments.length || a.info?.referenceFolder" class="chips">
            <div v-if="a.info?.referenceFolder" class="implicit" data-external-folder :title="a.info.referenceFolder">
              <button type="button" :disabled="configuring||a.permission==='readOnly'" @click="context('folder')">
                <LIcon name="folder" /><small>{{ a.permission==='readOnly'?t('agent.blocked'):t('agent.referenceLabel') }}</small>
                <span>{{ a.info.referenceFolder.split(/[\\/]/).at(-1) }}</span>
              </button>
              <LButton variant="subtle" icon="close" icon-only :disabled="configuring" :label="t('agent.releaseFolder')"
                :title="t('agent.releaseFolder')" @click="a.referenceFolder('remove')" />
            </div>
            <div v-if="a.linked" class="implicit" data-reference :title="referenceTitle">
              <button type="button" :disabled="!a.thumbnail" @click="image = image ? '' : a.thumbnail">
                <img v-if="a.thumbnail" :src="a.thumbnail" alt="" />
                <LIcon v-else :name="linkedIcon" />
                <span>{{ a.linked.name }}</span>
                <small v-if="lines">{{ lines }}</small>
              </button>
              <LButton variant="subtle" icon="close" icon-only :label="t('agent.unlinkResource')" :title="t('agent.unlinkResource')"
                @click="a.excluded = a.linked.path; image = ''" />
            </div>
            <div v-for="(f, i) in a.attachments" :key="i" :data-attachment="f.image ? 'image' : 'file'" :title="f.name">
              <button :disabled="!f.image" @click="image = image ? '' : (f.image ?? '')">
                <img v-if="f.image" :src="f.image" alt="" /><LIcon v-else name="file" /><span>{{ f.name }}</span>
              </button>
              <LButton
                variant="subtle"
                icon="close"
                icon-only
                :label="t('agent.delete')" :title="t('agent.delete')"
                @click="
                  a.attachments.splice(i, 1);
                  image = '';
                "
              />
            </div>
          </div>
          <img
            v-if="image"
            class="attachment-preview"
            :src="image"
            :alt="t('agent.image')"
            @click="image = ''"
          />
          <div ref="fieldWrap" class="field-wrap">
            <div class="caret-layer" aria-hidden="true">
              <span class="caret-aura" />
              <span class="caret-rail" />
              <span ref="sparkHost" class="spark-pool"><i /><i /><i /><i /></span>
            </div>
            <textarea
              ref="area"
              v-model="input"
              :readonly="listening"
              aria-keyshortcuts="Enter Shift+Enter"
              rows="2"
              maxlength="18000"
              :aria-label="t('agent.prompt')"
              :placeholder="listening ? (a.capture === 'recording' ? voiceStatus : '') : prompt"
              @keydown="key"
              @keyup="syncCaretOnly"
              @click="syncCaretOnly"
              @scroll.passive="syncCaretOnly"
              @paste="paste"
            />
          </div>
          <div v-if="listening" class="voice-controls">
            <LButton
              data-discard
              variant="subtle"
              icon="close"
              icon-only
              :label="t('agent.discard')"
              :title="t('agent.discard')"
              @click="a.stopMic()"
            />
            <VoiceWave v-if="a.capture === 'recording'" :meter="a" />
            <span v-else class="voice-wait" role="status">{{ voiceStatus }}</span>
            <LButton
              data-finish
              variant="subtle"
              :label="t('agent.finish')"
              :title="t('agent.finish')"
              :disabled="a.capture !== 'recording'"
              @click="a.finishMic()"
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" />
              </svg>
            </LButton>
          </div>
          <div v-else class="toolbar">
            <input
              hidden
              type="file"
              multiple
              ref="file"
              accept=".png,.jpg,.jpeg,.webp,.tga,.mcstructure,.mcaddon,.mcpack,.mcworld,.mctemplate,.zip,.md,.txt,.json,.jsonc,.lang,.mcfunction,.ts,.js,.mjs,.cjs,.molang,.yaml,.yml,.glsl,.hlsl,.material"
              @change="files(Array.from(file?.files ?? []))"
            />
            <LMenu :label="t('agent.attach')" :items="attach" @select="context">
              <template #trigger="{ toggle }"
                ><LButton
                  data-attach
                  variant="subtle"
                  icon="plus"
                  icon-only
                  :label="t('agent.attach')"
                  :title="t('agent.attach')"
                  :disabled="configuring"
                  @click="toggle"
              /></template>
            </LMenu>
            <ModelPicker :agent="a" :active="active" :disabled="configuring" />
            <LButton
              v-if="a.info?.speech.ready"
              data-mic
              variant="subtle"
              :disabled="locked"
              :label="t('agent.mic')"
              :title="t('agent.mic')"
              @click="a.mic()"
            >
              <svg
                viewBox="0 0 20 20"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <rect x="7" y="2" width="6" height="10" rx="3" />
                <path d="M4 9a6 6 0 0 0 12 0M10 15v3" />
              </svg>
            </LButton>
            <LButton v-if="a.running" data-stop :title="t('agent.pause')" :label="t('agent.pause')" @click="a.stop()"
              ><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
                <rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" /></svg
            ></LButton>
            <LButton
              v-else
              data-send
              variant="primary"
              :label="t('agent.send')"
              :title="t('agent.send')"
              :disabled="locked || a.log.loading || !a.canSend"
              @click="sendNow"
            >
              <svg
                viewBox="0 0 20 20"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M10 16.5V3.5m-5.5 5.5L10 3.5 15.5 9" />
              </svg>
            </LButton>
          </div>
        </div>
        <small v-if="a.running" class="step-note" data-next-settings>{{ t('agent.nextSettings') }}</small>
        <div v-if="!listening" class="permission-line" :data-policy="a.permission">
          <AccessPicker :agent="a" :active="active" :disabled="configuring" />
          <LTooltip :text="t('agent.planOnce')">
            <button type="button" data-plan :aria-pressed="a.command.plan" :aria-label="t('agent.planOnce')" :disabled="configuring" @click="togglePlan">
              <svg v-if="!a.command.plan" viewBox="0 0 20 20" width="13.5" height="13.5" fill="none" stroke="currentColor"
                   stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m2.5 5 1.5 1.5L6.5 3.5M9.5 5h8M3 10h1.2m5.3 0h8M3 15h1.2m5.3 0h8" />
              </svg>
              {{ planCommand }}<LIcon v-if="a.command.plan" name="close" />
            </button>
          </LTooltip>
        </div>
      </div>
    </template>
  </section>
</template>
