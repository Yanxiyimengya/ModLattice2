<script setup lang="ts">
import PackageContents from '../editor/native/PackageContents.vue';
import ArchiveContents from '../start/ArchiveContents.vue';
import type { ArchiveChoice } from '../../electron/platforms/bedrock/archive';
import { computed, ref, type ObjectDirective } from 'vue';
import { LButton, LIcon } from 'lattice-ui';
import { t } from '../../electron/i18n';
import { planCommand } from '../../electron/agent/composer';
import type { Agent } from './useAgent';
import type { Message } from '../../electron/agent/protocol';
import { canResume, type Outcome, type Turn } from '../../electron/agent/core/protocol';
import { label, toolName } from './labels';
import ReplyCode from './ReplyCode.vue';
import ReplyText from './ReplyText.vue';
import Result from './Result.vue';
import { object as recordValue } from '../../electron/agent/core/data';
import AgentActivity from './AgentActivity.vue';
import DeletionFiles from './DeletionFiles.vue';
import MoveFiles from './MoveFiles.vue';

const { agent: a, message: m, token } = defineProps<{ agent: Agent; message?: Message; token: string }>();
const emit = defineEmits<{ draft: [value: string] }>();
const draft = (value: string) => emit('draft', value);
const locked = computed(() => a.running || a.capture !== 'idle');
const names = computed(() => m?.attachments ?? a.live.names);
const reference = computed(() => m ? m.reference : a.live.reference);
const turns = computed<Turn[]>(() => m?.report.turns ?? a.live.turns);
const outcomes = computed(() => m ? turns.value.flatMap(turn => turn.outcomes) : a.results);
const activeThread = computed(() => m?.thread ?? a.live.thread);
const visualCount = computed(() => {
  let count = 0;
  for (const o of outcomes.value) {
    if (!o.result.ok) continue;
    const v = o.result.value;
    if (!recordValue(v)) continue;
    if (o.call.name.startsWith('mcp_') && Array.isArray(v.mcpMedia)) {
      count += v.mcpMedia.filter(f => recordValue(f) && ['available', 'model_unsupported'].includes(String(f.previewStatus))).length;
    } else if (v.kind === 'image' || (v.kind === 'tga' && v.previewStatus)) {
      count += 1;
    }
  }
  return count;
});
const failedCount = computed(() =>
  outcomes.value.filter(o => !o.result.ok || (recordValue(o.result.value) && o.result.value.verified === false)).length
);
function thoughtSnippet(text: string) {
  const line = text.split(/\r?\n/).map(s => s.trim()).find(Boolean) ?? '';
  return line.length > 72 ? line.slice(0, 72) + '…' : line;
}
type TraceItem =
  | { kind: 'thinking'; key: string; text: string; ms?: number; live: boolean }
  | { kind: 'tool'; key: string; outcome: Outcome }
  | { kind: 'pending'; key: string; name: string };
const traceItems = computed<TraceItem[]>(() => {
  const list: TraceItem[] = [];
  const seen = new Set<string>();
  turns.value.forEach((turn, i) => {
    if (turn.thinking) {
      list.push({
        kind: 'thinking',
        key: `think-${i}`,
        text: turn.thinking,
        ms: turn.thinkingMs,
        live: !m && a.live.thinking && i === turns.value.length - 1,
      });
    }
    for (const o of turn.outcomes) {
      seen.add(o.operation);
      list.push({ kind: 'tool', key: o.operation, outcome: o });
    }
  });
  if (!m) {
    for (const o of a.results) {
      if (!seen.has(o.operation)) list.push({ kind: 'tool', key: o.operation, outcome: o });
    }
    for (const [k, name] of a.live.tools.slice(a.results.length).entries()) {
      list.push({ kind: 'pending', key: `pending-${k}`, name });
    }
  }
  return list;
});
const thinkingCount = computed(() => traceItems.value.filter(item => item.kind === 'thinking').length);
const totalThinkingMs = computed(() => {
  let sum = 0, has = false;
  for (const item of traceItems.value) {
    if (item.kind === 'thinking' && item.ms !== undefined) { sum += item.ms; has = true; }
  }
  return has ? sum : undefined;
});
const grouped = computed(() => !!(m ? m.profile : a.live.profile) || outcomes.value.length > 1 || thinkingCount.value > 0);
const chainActive = computed(() => !m && (a.live.thinking || a.live.tools.length > a.results.length));
function formatSeconds(ms: number) {
  const s = Math.max(0.1, Math.round(ms / 100) / 10);
  return s >= 10 ? String(Math.round(s)) : String(s);
}
const chainLabel = computed(() => {
  if (!m && a.live.thinking) return t('agent.thinkingLive');
  if (plan.value.length) return `${t('agent.planned')} / ${plan.value.filter(p => p.state === 'done').length} / ${plan.value.length}`;
  const parts: string[] = [];
  if (thinkingCount.value === 1 && totalThinkingMs.value !== undefined) {
    parts.push(t('agent.thoughtFor', { seconds: formatSeconds(totalThinkingMs.value) }));
  } else if (thinkingCount.value > 0) {
    parts.push(thinkingCount.value === 1 ? t('agent.thinking') : t('agent.thinkingSteps', { count: thinkingCount.value }));
  }
  if (outcomes.value.length === 1) parts.push(toolName(outcomes.value[0]!.call.name));
  else if (outcomes.value.length > 1) parts.push(`${outcomes.value.length} ${t('agent.tools')}`);
  else if (!m && a.live.tools.length) parts.push(toolName(a.live.tools.at(-1)!));
  return parts.join(' · ');
});
const receipts = computed(() => {
  const host=outcomes.value.filter(o=>o.result.ok && !o.call.name.startsWith('mcp_') && !['external_item','run_command','external_audit'].includes(o.call.name))
    .map(o=>o.result.ok?o.result.value as {saved?:boolean;verified?:boolean}|null:null);
  return {saved:host.filter(v=>v?.saved===true).length,verified:host.filter(v=>v?.verified===true).length,
    failed:(m?m.activity:a.activity)?.terminals.filter(j=>j.state==='failed').length??0};
});
const unreadyTools=computed(()=>[...new Set(outcomes.value.filter(o=>!o.result.ok&&o.result.error==='not_ready').map(o=>toolName(o.call.name)))]);
const resumable = computed(() => !!m && !m.historyOnly && (canResume(m.report.status,!!m.profile)||!!m.report.retryStep));
const mismatch = computed(() => resumable.value && m?.permission && m.permission !== a.permission);
const unconfirmedMcp = computed(()=>m?.report.status==='uncertain'&&
  m.report.progress.some(step=>step.state==='uncertain'&&step.tool.startsWith('mcp_')));
const plan = computed(() => m?.report.mode === 'plan' ? m.report.progress : []);
const edits = computed(() => outcomes.value.filter(o =>
  o.result.ok && ['stack_change', 'stack_apply','item_edit','document_edit'].includes(o.call.name) &&
  (o.result.value as { changed?: boolean })?.changed
));
const resourceOf = (o:Outcome) => o.result.ok ? (o.result.value as {resource?:string})?.resource ?? '' : '';
const metricsOpen = ref(false);
function formatDuration(ms: number) {
  return ms < 1000 ? `${Math.round(ms)} ${t('agent.ms')}` : t('agent.jobSeconds', { count: Math.max(0.1, Math.round(ms / 100) / 10) });
}
function formatCount(n: number) {
  return n.toLocaleString();
}
const capability = (access:string) => label(({ draft:'review', save:'saveReview',batch:'batchReview',export:'exportReview',create:'createReview',import:'importTexture',undoCreate:'undoCreationReview',
  external:'externalAudit',delete:'deleteReview',read:'readAccess',plan:'reviewPlan', mcp:'peer',command:'runCommand',network:'webFetch' } as Record<string,string>)[access] ?? 'denied');
const summary = computed(() => {
  if (!m) return '';
  if (outcomes.value.some(o=>o.call.name==='item_undo_create' && o.result.ok)) return t('agent.creationUndone');
  if (outcomes.value.at(-1)?.call.name==='project_export' && m.report.status==='succeeded') return t('agent.exported');
  const written = outcomes.value.filter(o=>!o.call.name.startsWith('mcp_') && o.call.name!=='external_item' && o.result.ok &&
    (o.result.value as { saved?:boolean } | null)?.saved);
  if (written.length) {
    const deleted = written.flatMap(o=>o.call.name==='resource_delete' && o.result.ok
      ? (o.result.value as {resources:string[]}).resources : []);
    const pending = edits.value.filter(draft=>!(draft.result.ok && (draft.result.value as {saved?:boolean})?.saved) && !outcomes.value.slice(outcomes.value.indexOf(draft)+1)
      .some(o=>['item_save','document_save'].includes(o.call.name) && o.result.ok && resourceOf(o)===resourceOf(draft)));
    return [deleted.length && t('agent.deletedResources')+' / '+deleted.join(', '),
      pending.length && t('agent.changed')+' / '+[...new Set(pending.map(resourceOf))].join(', ')]
      .filter(Boolean).join(', ');
  }
  const edit = outcomes.value.find(o => o.call.name === 'stack_preview' && o.result.ok);
  const data = edit?.result.ok && edit.result.value as { from: number; to: number };
  if (edits.value.length) return (data ? data.from + ' → ' + data.to + ' / ' : '') + t('agent.changed');
  if (outcomes.value.some(o=>o.call.name==='run_command' && o.call.input.command==='shell')) return '';
  if (m.profile && m.permission!=='readOnly' && m.report.status==='succeeded') return t('agent.noWrites');
  return '';
});
const vArrive: ObjectDirective<HTMLElement, string> = {
  mounted(element, { value }) {
    if (!a.arrive(token, value) || matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)').matches) return;
    const from = value === 'user' ? 'translate3d(0, 6px, 0) scale(.985)' : 'translate3d(0, 5px, 0)';
    element.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' }],
      { duration: 195, easing: 'cubic-bezier(.16, 1, .3, 1)' });
  },
};
const replaced = computed(() => m?.report.proposal && (a.log.newer || a.log.messages.at(-1)?.id!==m.id));
const review = computed(() => m ? m.report.proposal : a.review);
const decision = computed(() => review.value?.details as Record<string, unknown> | undefined);
const authorizingAssets = computed(() => review.value?.tool === 'external_assets_authorize');
const authorizedDirectory = computed(() => (decision.value?.request as {directory?:string}|undefined)?.directory ?? review.value?.target);
const steps = computed(() => decision.value?.steps as { title:string; tool:string; access:string; input:Record<string,unknown> }[] | undefined);
const changes = computed(() => decision.value?.changes as {path:string; from:unknown; to:unknown}[] | undefined);
const creating = computed(() => !!m && review.value?.capability==='create');
const deleting = computed(() => review.value?.capability==='delete');
const visibleChanges = computed(() => creating.value
  ? changes.value?.filter(c=>!c.path.startsWith('minecraft:item/components/minecraft:icon') &&
      c.path!=='minecraft:item/components/minecraft:max_stack_size')
  : changes.value);
const binding = computed(() => decision.value?.binding as {path:string;key:string} | undefined);
const companions = computed(() => decision.value?.companions as {path:string}[] | undefined);
type ReviewedModule={name:string;version:string};
type ReviewedFile={path:string;created:boolean;remove?:boolean;bytes:number;edit?:{removed:string;inserted:string};
  patches?:{pointer:string;removed:string;inserted:string}[]};
const batch=computed(()=>decision.value?.files as ReviewedFile[]|undefined);
const organized=computed(()=>decision.value?.resources as {path:string}[]|undefined);
const destination=computed(()=>decision.value?.virtualFolder ?? (decision.value?.placement as {virtualFolder?:string}|undefined)?.virtualFolder);
const expanded = ref(false);
const edit = computed(() => decision.value?.edit as { removed: string; inserted: string } | undefined);

function copy(text: string) {
  void navigator.clipboard.writeText(text).catch(() => (a.error = 'denied'));
}
</script>
<template>
  <article :data-status="m?.report.status" :data-seq="m?.seq" :class="{ live: !m }">
    <div v-arrive="'user'" class="question">
      <code v-if="(m?.mode ?? a.live.mode) === 'plan'">{{ planCommand }} </code>{{ m ? m.goal : a.live.goal }}
      <small v-if="reference" :title="reference"><LIcon name="link" />{{ reference.split('/').at(-1) }}</small>
      <small v-if="names.length"><LIcon name="file" />{{ names.join(', ') }}</small>
    </div>
    <div v-if="summary" class="step-note">
      {{ summary }}
    </div>
    <small v-if="m?.report.missingChecks?.length" class="step-note">
      {{ t('agent.missingChecks',{tools:m.report.missingChecks.map(name=>toolName(name)).join(' · ')}) }}
    </small>
    <small v-if="m?.report.partialCompletion" class="step-note" data-partial-completion>
      {{ !m.report.partialCompletion.saved && !m.report.partialCompletion.drafts && m.report.partialCompletion.denied===m.report.partialCompletion.failedAttempts
        ? t('agent.skippedCalls',m.report.partialCompletion) : t('agent.partialCompletion',m.report.partialCompletion) }}
    </small>
    <small v-if="m?.report.status==='uncertain'" class="step-note">{{ t(unconfirmedMcp?'agent.mcpUnconfirmed':'agent.uncertainNoReplay') }}</small>
    <small v-else-if="m?.report.status==='paused' && m.report.reason==='denied'" class="step-note">{{ t('agent.refusedRemainder') }}</small>
    <AgentActivity v-if="m?.activity || (!m && a.activity)" :agent="a" :activity="(m ? m.activity : a.activity)!" :live="!m" />
    <template v-if="!m">
      <small v-if="a.live.retry">{{ label(a.live.retry) }} <template v-if="a.live.waitMs">{{ t('agent.retryWait',{ms:a.live.waitMs}) }}</template></small>
      <details v-if="a.live.plan.length" class="observations">
        <summary>{{ t('agent.planned') }} / {{ a.live.done }} / {{ a.live.plan.length }}
          <template v-if="a.live.plan[a.live.done]"> / {{ toolName(a.live.plan[a.live.done]) }}</template>
        </summary>
        <div v-for="(name, i) in a.live.plan" :key="i" class="progress">
          <LIcon :name="i < a.live.done ? 'check' : i === a.live.done ? 'more' : 'minus'" />{{ toolName(name) }}
        </div>
      </details>
    </template>
    <details v-if="grouped && traceItems.length" class="observations trace-chain" :class="{ active: chainActive }" :open="!m || undefined">
      <summary class="chain-summary">
        <span v-if="chainActive" class="trace-orb" aria-hidden="true" />
        <svg v-else class="chain-glyph" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 1.75 9.55 6.45 14.25 8 9.55 9.55 8 14.25 6.45 9.55 1.75 8 6.45 6.45Z" />
        </svg>
        <span class="chain-title" :class="{ shimmering: !m && a.live.thinking }">{{ chainLabel }}</span>
        <span v-if="visualCount" class="chain-pill visual" :title="t('agent.pictureCount', { count: visualCount })">
          <LIcon name="eye" />{{ visualCount }}
        </span>
        <span v-if="failedCount" class="chain-pill fail">{{ failedCount }}</span>
        <LIcon name="chevronRight" class="trace-chevron" />
      </summary>
      <div class="chain-list">
        <template v-for="item in traceItems" :key="item.key">
          <details v-if="item.kind === 'thinking'" class="trace-step trace-thinking" :class="{ live: item.live }" :open="item.live || undefined">
            <summary class="trace-summary">
              <span v-if="item.live" class="trace-orb small" aria-hidden="true" />
              <svg v-else class="trace-think-icon" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M8 2a4.25 4.25 0 0 0-2.5 7.68c.42.31.7.79.75 1.32h3.5c.05-.53.33-1.01.75-1.32A4.25 4.25 0 0 0 8 2Zm-1.5 10.75h3M7 14h2" />
              </svg>
              <span class="trace-title" :class="{ shimmering: item.live }">
                <template v-if="item.live">{{ t('agent.thinkingLive') }}</template>
                <template v-else-if="item.ms !== undefined">{{ t('agent.thoughtFor', { seconds: formatSeconds(item.ms) }) }}</template>
                <template v-else>{{ t('agent.thinking') }}</template>
              </span>
              <span v-if="!item.live && thoughtSnippet(item.text)" class="trace-brief">{{ thoughtSnippet(item.text) }}</span>
              <LIcon name="chevronRight" class="trace-chevron" />
            </summary>
            <div class="trace-body">
              <ReplyCode :text="item.text" language="" :label="t('agent.thinking')" :pending="item.live" class="thinking-code" />
            </div>
          </details>
          <Result
            v-else-if="item.kind === 'tool'"
            :agent="a"
            :thread="activeThread"
            :disabled="locked"
            :draft-occupied="!!a.draft"
            @draft="draft"
            @reveal="a.revealSource"
            :outcome="item.outcome"
          />
          <div v-else class="trace-pending">
            <span class="trace-spinner" aria-hidden="true" />
            <span class="trace-pending-name">{{ toolName(item.name) }}</span>
          </div>
        </template>
      </div>
    </details>
    <template v-for="(turn, i) in turns" :key="i">
      <img v-if="turn.picture" v-arrive="'assistant'" class="feedback-image" :src="turn.picture" :alt="t('agent.image')" />
      <ReplyText v-if="turn.text" v-arrive="'assistant'" :text="turn.text" :agent="a"
        :streaming="!m && a.live.streaming && i === turns.length - 1" />
      <Result
        v-if="!grouped && turn.outcomes.length"
        :agent="a"
        :thread="activeThread"
        :disabled="locked"
        :draft-occupied="!!a.draft"
        :default-open="true"
        v-arrive="'result'"
        :outcome="turn.outcomes[0]"
        @draft="draft"
        @reveal="a.revealSource"
      />
    </template>
    <template v-if="m">
      <details v-if="m.report.changes?.length && (m.report.changes.length>1 || m.report.changes[0].paths.length>1 || m.report.changes[0].edits)"
        class="observations" data-changes>
        <summary>{{ t('agent.changeSet') }} / {{ m.report.changes.length }}</summary>
        <div v-for="change in m.report.changes" :key="change.operation" class="step-note">
          <span :title="change.operation">{{ toolName(change.tool) }} / {{ change.saved ? t('agent.savedItem') : t('agent.draft') }}</span>
          <span v-if="!change.verified"> / {{ t('agent.verification_failed') }}</span>
          <div v-for="path in change.paths" :key="path">
            <code>{{ path }}</code>
            <template v-for="(edit,i) in change.edits?.filter(e=>e.path===path)" :key="i">
              <code v-if="edit.pointer">{{ edit.pointer }}</code>
              <pre v-if="edit.removed" class="removed">− {{ edit.removed }}</pre>
              <pre v-if="edit.inserted" class="inserted">+ {{ edit.inserted }}</pre>
            </template>
          </div>
        </div>
      </details>
      <p
        v-if="
          m.report.reason &&
          !['consent_pending', 'interrupted', 'cancelled'].includes(m.report.reason) &&
          (m.report.providerFailure || m.report.limitFailure || (grouped && m.report.status!=='partial') || !m.report.turns.some((turn) =>
            turn.outcomes.some((o) => !o.result.ok && o.result.error === m.report.reason)
          ))
        "
        class="reason"
      >
        <strong v-if="m.report.reason==='not_ready' && unreadyTools.length">{{ unreadyTools.join(' / ') }} · </strong>
        {{ m.report.limitFailure ? t(({context:'agent.limitContext',request:'agent.limitRequest',toolInput:'agent.limitToolInput',reply:'agent.limitReply',stream:'agent.limitStream'} as const)[m.report.limitFailure.stage]) : label(m.report.reason) }}
        <small v-if="m.report.limitFailure?.request" class="provider-detail" data-limit-failure>
          {{ t('agent.limitRequestNo',{request:m.report.limitFailure.request}) }}
          <template v-if="m.report.limitFailure.tool"> <code>{{ m.report.limitFailure.tool }}</code></template>
          <template v-if="m.report.limitFailure.maximum && m.report.limitFailure.amount">
            {{ t('agent.limitBytes',{amount:m.report.limitFailure.amount,maximum:m.report.limitFailure.maximum}) }}
          </template>
        </small>
        <small v-if="m.report.providerFailure" class="provider-detail" data-provider-failure
          :title="[t('agent.providerCall',{request:m.report.providerFailure.request,attempt:m.report.providerFailure.attempt}),
            label('providerStage.'+m.report.providerFailure.stage),m.report.providerFailure.signal??m.report.reason,
            m.report.providerFailure.frame?.at,m.report.providerFailure.frame?.toolIssue].filter(Boolean).join('\n')">
          <code v-if="m.report.providerFailure.httpStatus">HTTP {{ m.report.providerFailure.httpStatus }}</code>
          <template v-else>{{ label('providerStage.'+m.report.providerFailure.stage) }}</template>
          <template v-if="m.report.providerFailure.detailCode"> {{ t('agent.providerCode',{code:m.report.providerFailure.detailCode}) }}</template>
          <template v-if="m.report.providerFailure.outputStarted"> {{ t('agent.partialStream') }}</template>
          <template v-if="m.report.providerFailure.retryAfterMs"> {{ t('agent.providerWait',{seconds:Math.ceil(m.report.providerFailure.retryAfterMs/1000)}) }}</template>
        </small>
      </p>
      <small v-if="mismatch" class="step-note">{{ t('agent.resumePermission',{ permission:label(m.permission!) }) }}</small>
      <div class="foot-wrap">
        <div class="foot">
          <span class="foot-status" :data-state="m.report.status">
            <LIcon v-if="m.report.status === 'succeeded'" name="check" />
            <template v-else>{{ label(m.report.status === 'running' ? 'paused' : m.report.status) }}</template>
          </span>
          <button
            type="button"
            class="metrics-toggle"
            :aria-expanded="metricsOpen"
            :title="t('agent.metrics')"
            @click="metricsOpen = !metricsOpen"
          >
            <span>{{ t('agent.metrics') }}</span>
            <LIcon name="chevronRight" class="trace-chevron" />
          </button>
          <div class="foot-actions">
            <LButton
              v-if="m.report.turns.some((turn) => turn.text)"
              variant="subtle"
              icon="copy"
              icon-only
              :label="t('agent.copy')" :title="t('agent.copy')"
              @click="copy(m.report.turns.map((turn) => turn.text).join('\n'))"
            />
            <LButton v-if="m.profile && !m.historyOnly && !m.report.proposal && m.report.status!=='succeeded'"
              variant="subtle" icon="chevronRight" data-continue-task :disabled="locked"
              :label="t('agent.freshTask')" :title="t('agent.freshTask')" @click="a.execute(undefined,undefined,m)">{{ t('agent.freshTaskShort') }}</LButton>
            <LButton
              v-if="resumable && !m.report.proposal && (!unconfirmedMcp||m.profile)"
              variant="subtle"
              icon="reset"
              data-resume
              :icon-only="m.report.status==='partial'" :label="t(m.report.reason==='denied'?'agent.resumeIndependent':'agent.resume')"
              :title="t(m.report.reason==='denied'?'agent.resumeIndependent':'agent.resume')"
              :disabled="locked || (!!mismatch && !m.profile)"
              @click="a.execute(m)"
              >{{ t(m.report.status==='uncertain'&&!unconfirmedMcp?'agent.verifyReceiptResume':m.report.reason==='denied'?'agent.resumeIndependent':'agent.resume') }}</LButton
            >
            <LButton
              v-if="(!resumable || m.report.retryStep || unconfirmedMcp) && !m.profile && !m.report.proposal && !m.report.partialCompletion?.saved && !m.report.partialCompletion?.drafts && m.report.status !== 'succeeded'"
              variant="subtle"
              icon="reset"
              icon-only
              :label="t('agent.retry')" :title="t('agent.retry')"
              :disabled="locked"
              @click="draft(m.goal)"
            />
          </div>
        </div>
        <section v-if="metricsOpen" class="metrics-panel" :aria-label="t('agent.metrics')">
          <div class="metrics-head">
            <code class="metrics-model">{{ m.report.model?.id ?? t('agent.direct') }}</code>
            <span class="metrics-time">{{ formatDuration(m.report.metrics.wallMs) }}</span>
          </div>
          <div class="metrics-tags">
            <span class="metrics-tag">{{ label(m.mode) }}</span>
            <span class="metrics-tag">{{ label(m.permission ?? (m.mode === 'ask' ? 'readOnly' : 'onDemand')) }}</span>
            <span v-if="m.effort" class="metrics-tag">{{ t('agent.effort') }} {{ label('effort.' + m.effort) }}</span>
            <span v-if="m.report.metrics.modelRequests" class="metrics-tag">{{ t('agent.requestCount', { count: m.report.metrics.modelRequests }) }}</span>
          </div>
          <div class="metrics-list">
            <div class="metrics-row">
              <span>{{ t('agent.est') }}</span>
              <span class="metrics-num">{{ formatCount(m.report.metrics.estimatedInput) }} ↑　{{ formatCount(m.report.metrics.estimatedOutput) }} ↓</span>
            </div>
            <div v-if="m.report.metrics.usageReports" class="metrics-row">
              <span>{{ t('agent.actual') }}</span>
              <span class="metrics-num">{{ formatCount(m.report.metrics.reportedInput) }} ↑　{{ formatCount(m.report.metrics.reportedOutput) }} ↓　{{ t('agent.cachedInput', { count: m.report.metrics.reportedCached }) }}</span>
            </div>
            <div class="metrics-note">{{ t('agent.toolStats',{calls:m.report.metrics.toolCalls,exec:m.report.metrics.executions,failed:m.report.metrics.failures ?? '—',reviews:m.report.metrics.reviews,retries:m.report.metrics.retries}) }}</div>
            <div class="metrics-note">{{ t('agent.receipts',receipts) }}</div>
            <template v-if="m.report.metrics.window">
              <div v-if="m.report.metrics.autoContext" class="metrics-note">{{ t('agent.autoWindowStats',{input:m.report.metrics.lastInput??0,tools:m.report.metrics.activeTools??0,schema:m.report.metrics.schemaTokens??0}) }}</div>
              <div v-else class="metrics-note">{{ t('agent.windowStats',{window:m.report.metrics.window,output:m.report.metrics.output??0,tools:m.report.metrics.activeTools??0,schema:m.report.metrics.schemaTokens??0}) }}</div>
              <div class="metrics-note">{{ t('agent.returnStats',{full:m.report.metrics.fullResults??0,partial:m.report.metrics.partialResults??0,compacted:m.report.metrics.compactions,dropped:m.report.metrics.droppedTurns??0}) }}</div>
              <div class="metrics-note">{{ t('agent.reuseStats',{repeat:m.report.metrics.repeats??0,hit:m.report.metrics.cacheHits??0,cross:m.report.metrics.crossReads??0,stalls:m.report.metrics.stalled??0}) }}</div>
              <div v-if="m.report.metrics.sourceFiles" class="metrics-note">{{ t('agent.sourceCoverageStats',{visible:m.report.metrics.sourceVisibleCharacters??0,collected:m.report.metrics.sourceCollectedCharacters??0,complete:m.report.metrics.sourceComplete??0,files:m.report.metrics.sourceFiles}) }}</div>
            </template>
          </div>
        </section>
      </div>
    </template>
    <small v-if="m?.historyOnly && canResume(m.report.status,!!m.profile)" class="step-note" data-history-only>{{ t('agent.relocatedHistory') }}</small>
    <small v-else-if="replaced" class="step-note">{{ t('agent.replaced') }}</small>
    <template v-else-if="!m || (!m.historyOnly && m.report.proposal)">
      <div v-if="review && decision" class="review" :data-review="review.capability">
        <b>{{ review.capability==='network'||review.tool==='package_import'||authorizingAssets ? toolName(review.tool) : capability(review.capability) }}</b>
        <template v-if="creating">
          <b>{{ decision.displayName || decision.identifier }} / {{ decision.preset === 'plain' ? t('agent.plainItem') : decision.preset }}</b>
          <small>{{ decision.identifier }} / {{ decision.format }} / {{ t('agent.stack') }} {{ decision.stack }}</small>
        </template>
        <template v-if="review.capability === 'plan'">
          <small>{{ t('agent.planScope') }}</small>
          <div v-for="(step,i) of steps" :key="i" class="plan-step">
            <b>{{ i+1 }}. {{ step.title }}</b>
            <small>{{ toolName(step.tool) }}<template v-if="step.tool!=='package_import'"> / {{ capability(step.access) }}</template></small>
            <code v-if="Object.keys(step.input ?? {}).length">{{ JSON.stringify(step.input) }}</code>
          </div>
        </template>
        <template v-else-if="deleting">
          <small>{{ t('agent.deleteScope') }}</small>
          <DeletionFiles :data="decision" />
        </template>
        <code v-else>{{ authorizingAssets ? authorizedDirectory : review.target }}</code>
        <template v-if="review.capability==='network'">
          <small>{{ t('agent.webScope') }}</small>
          <code v-if="decision.query">{{ decision.query }}</code>
          <code>{{ decision.url }}</code>
          <small>{{ t('agent.networkRoute',{dns:String(decision.dns),proxy:String(decision.proxy)}) }}</small>
          <small v-if="decision.render">{{ t('agent.renderScope') }}</small>
        </template>
        <template v-if="authorizingAssets">
          <small data-asset-authorization-scope>{{ t('agent.assetAuthorizationScope') }}</small>
        </template>
        <template v-else-if="review.capability==='external'">
          <small>{{ t('agent.auditScope') }}</small>
          <code>{{ a.info?.referenceFolder }}</code>
          <pre>{{ JSON.stringify(decision.request,null,2) }}</pre>
        </template>
        <template v-if="review.capability==='command'">
          <small v-if="decision.background">{{ t('agent.jobBackground') }}</small>
          <small>{{ t('agent.commandScope') }}</small>
          <code>{{ JSON.stringify(decision.args) }} / {{ t('agent.timeoutMs',{ms:String(decision.timeoutMs)}) }}</code>
          <code v-for="file in decision.inputs as ReviewedFile[]" :key="file.path">{{ file.path }}</code>
          <pre v-if="decision.script">{{ decision.script }}</pre>
        </template>
        <template v-if="review.capability==='mcp'">
          <small>{{ t('agent.mcpReview') }}</small>
          <pre>{{ JSON.stringify(decision.arguments,null,2) }}</pre>
        </template>
        <template v-if="review.capability==='export'">
          <small>{{ t('agent.exportScope') }}</small>
          <small v-if="decision.output==='randomTemplate'">{{ t('native.outRandomHint') }}</small>
          <small>{{ decision.target }} / .{{ decision.extension }} / {{ decision.bytes }} B</small>
          <PackageContents :parts="decision.contents"/>
          <code>{{ t('agent.exportChecksum', { hash: String(decision.hash) }) }}</code>
        </template>
        <small v-if="review.tool==='texture_register' && binding">{{ binding.key }} → {{ binding.path }}</small>
        <code v-if="destination!==undefined">{{ t('agent.destinationFolder') }} / {{ destination || '.' }}</code>
        <template v-if="review.tool==='resource_organize'">
          <code v-for="entry in organized" :key="entry.path">{{ entry.path }}</code>
        </template>
        <MoveFiles v-else-if="review.tool==='resource_move'" :data="decision"/>
        <template v-else-if="batch">
          <small>{{ t('agent.batchScope') }}</small>
          <small v-if="decision.entry">{{ decision.entry }} / {{ decision.target }}</small>
          <small v-for="module in decision.modules as ReviewedModule[]" :key="module.name">{{ module.name }} / {{ module.version }}</small>
          <details v-for="file in batch" :key="file.path" :open="file.created || batch.length===1 || !file.patches" class="batch-file">
            <summary>{{ t(file.remove?'native.langRemove':file.created ? 'agent.newFile' : 'agent.updateFile') }} / {{ file.path }} / {{ file.bytes }} B</summary>
            <template v-for="change in file.patches" :key="change.pointer">
              <code>{{ change.pointer }}</code>
              <pre v-if="change.removed" class="removed">− {{ change.removed }}</pre>
              <pre v-if="change.inserted" class="inserted">+ {{ change.inserted }}</pre>
            </template>
            <pre v-if="file.edit?.removed" class="removed">− {{ file.edit.removed }}</pre>
            <pre v-if="file.edit?.inserted" class="inserted">+ {{ file.edit.inserted }}</pre>
          </details>
        </template>
        <small v-if="review.tool==='document_save' || review.tool==='document_edit' && decision.save">{{ t('agent.saveScope') }}</small>
        <small v-if="review.tool==='document_edit' && !decision.save">{{ t('agent.unsaved') }}</small>
        <template v-if="review.tool==='package_import'">
          <small>{{ t('agent.packageScope') }}</small>
          <small>{{ decision.source }} → {{ decision.name }} / {{ decision.version }} / {{ decision.namespace }}</small>
          <ArchiveContents :entry="decision.entry as ArchiveChoice" :target="String(decision.version)"/>
          <code>{{ t('agent.exportChecksum',{hash:String(decision.hash)}) }}</code>
        </template>
        <template v-else-if="review.capability==='import'">
          <small>{{ decision.source }} / {{ decision.bytes }} B</small>
          <small>{{ t('agent.importScope') }}</small>
        </template>
        <template v-if="review.capability === 'draft' && decision.to !== undefined">
          <small
            >{{ decision.identifier }} / 
            {{ t('agent.revision', { count: Number(decision.revision) }) }}</small
          ><code>{{ String(decision.path).split('/').slice(-1)[0] }}</code>
          <div class="diff">
            <del>− {{ decision.from }}</del
            ><ins>+ {{ decision.to }}</ins>
          </div>
          <small>{{ t('agent.unsaved') }}</small>
        </template>
        <template v-else-if="changes">
          <small v-if="!creating">{{ decision.identifier }} / {{ decision.format }}</small>
          <template v-for="change in visibleChanges" :key="change.path">
            <code>{{ change.path }}</code>
            <div class="diff">
              <del v-if="change.from !== null">− {{ JSON.stringify(change.from) }}</del>
              <ins>+ {{ JSON.stringify(change.to) }}</ins>
            </div>
          </template>
          <small v-if="binding">{{ binding.key }} → {{ binding.path }}</small>
          <small v-if="!creating">{{ t(review.capability==='save' || decision.save ? 'agent.saveScope' : review.capability==='create' ? 'agent.createScope' : 'agent.unsaved') }}</small>
        </template>
        <template v-if="companions?.length">
          <small>{{ t('agent.companions') }}</small>
          <code v-for="file in companions" :key="file.path">{{ file.path }}</code>
        </template>
        <small v-if="review.capability==='undoCreate'">{{ t('agent.undoCreationScope') }}</small>
        <details v-if="edit" :open="review.tool==='document_edit' || !creating && review.capability !== 'draft'">
          <summary>{{ t('agent.nativeDiff') }}</summary>
          <code>{{ decision.path }}</code>
          <pre class="removed" v-if="edit.removed">− {{ edit.removed }}</pre>
          <pre class="inserted" v-if="edit.inserted">+ {{ edit.inserted }}</pre>
          <small v-if="!decision.changed">{{ t('agent.unchanged') }}</small>
        </details>
        <details v-else-if="!steps && !batch && !deleting" @toggle="expanded = ($event.target as HTMLDetailsElement).open">
          <summary>{{ t('agent.details') }}</summary>
          <pre v-if="expanded">{{ JSON.stringify(decision, null, 2) }}</pre>
        </details>
        <template v-if="m">
          <small>{{ t('agent.previewPrompt') }}</small>
          <div class="actions">
            <LButton data-confirm-change :variant="deleting ? 'danger' : 'primary'" :disabled="locked || !!mismatch" @click="a.execute(m,'approve')">{{ t(deleting ? 'folders.deleteFiles' : authorizingAssets ? 'agent.assetAuthorizationApprove' : 'agent.confirmChange') }}</LButton>
            <LButton data-cancel-change :disabled="locked || !!mismatch" @click="a.execute(m,'deny')">{{ t('agent.cancel') }}</LButton>
          </div>
        </template>
        <div v-else class="actions">
          <LButton data-approve :variant="deleting ? 'danger' : 'primary'" @click="a.decide('approve')">{{
            deleting ? t('folders.deleteFiles') : authorizingAssets ? t('agent.assetAuthorizationApprove') : review.capability === 'plan' ? t('agent.runPlan') : review.capability === 'draft' && !decision.save ? t('agent.apply') : t('agent.approve')
          }}</LButton>
          <LButton data-deny @click="a.decide('deny')">{{ t('agent.deny') }}</LButton>
          <LButton data-later variant="subtle" @click="a.decide('later')">{{ t('agent.later') }}</LButton>
        </div>
      </div>
      <div v-else class="progress">
        <i />{{ t('agent.working')
        }}<LButton variant="subtle" icon="close" icon-only :label="t('agent.cancel')" :title="t('agent.cancel')" @click="a.stop(true)" />
      </div>
    </template>
  </article>
</template>
