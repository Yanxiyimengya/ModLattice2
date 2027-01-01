<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {LButton,LIcon} from 'lattice-ui';
import type {Activity,ActivityJob} from '../../electron/agent/protocol';
import {t} from '../../electron/i18n';
import {toolName,label} from './labels';
import type { Agent } from './useAgent';
import ReplyCode from './ReplyCode.vue';
import ReplyText from './ReplyText.vue';

const {activity,agent,live}=defineProps<{activity:Activity;agent:Agent;live:boolean}>();
const expanded=ref(true);
const selected=ref(new Set<string>());
const now=ref(Date.now());
const jobs=computed(()=>[...activity.agents,...activity.terminals]);
const total=computed(()=>activity.tasks.length||jobs.value.length);
const done=computed(()=>(activity.tasks.length?activity.tasks:jobs.value).filter(x=>x.state==='done').length);
const running=computed(()=>live&&jobs.value.some(j=>j.state==='running'));
let clock:number|undefined;
watch(running,on=>{
  window.clearInterval(clock);
  if (on) clock=window.setInterval(()=>now.value=Date.now(),1000);
},{immediate:true});
onBeforeUnmount(()=>window.clearInterval(clock));
function duration(j:ActivityJob) {
  return t('agent.jobSeconds',{count:Math.max(0,Math.round(((j.ended??now.value)-j.started)/100)/10)});
}
function state(s:string) {
  if (!live&&s==='running') return t('agent.jobUnfinished');
  return label(({done:'jobDone',running:'jobActive',pending:'jobWaiting',blocked:'jobBlocked'} as Record<string,string>)[s]??s);
}
function pretty(data:string) {
  try { return JSON.stringify(JSON.parse(data),null,2); }
  catch { return data+'…'; }
}
function toggle(id:string) {
  if (selected.value.has(id)) selected.value.delete(id);
  else {
    // Let the reader follow a child without live parent output moving the log.
    agent.log.pinned=false;
    selected.value.add(id);
  }
}
</script>

<template>
  <section v-if="total" class="run-work" data-activity :aria-label="t('agent.jobActivity')">
    <button class="work-head" :aria-expanded="expanded" @click="expanded=!expanded">
      <LIcon :name="expanded?'chevronDown':'chevronRight'"/>
      <strong>{{ activity.tasks.length?t('agent.workPlan'):t('agent.jobActivity') }}</strong>
      <span class="meter" role="progressbar" :aria-label="t('agent.workPlan')" :aria-valuenow="done" :aria-valuemax="total">
        <i :style="{width:100*done/total+'%'}"/>
      </span>
      <span class="fraction" data-fraction>{{ done }} / {{ total }}</span>
    </button>
    <div v-if="expanded" class="work-body">
      <ol v-if="activity.tasks.length" class="tasks">
        <li v-for="item in activity.tasks" :key="item.id" :data-state="!live&&item.state==='running'?'interrupted':item.state" :title="state(item.state)">
          <span class="mark" aria-hidden="true"><LIcon v-if="item.state==='done'" name="check"/></span>
          <div><span>{{ item.title }}</span><small v-if="item.note">{{ item.note }}</small></div>
          <small v-if="item.state==='blocked'||item.state==='running'||item.state==='cancelled'">{{ state(item.state) }}</small>
        </li>
      </ol>
      <div v-if="activity.agents.length" class="group-title">
        <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="4" cy="3" r="2"/><circle cx="12" cy="8" r="2"/><circle cx="4" cy="13" r="2"/><path d="M4 5v6m0-6q0 3 4 3h2"/></svg>
        {{ t('agent.jobAgents') }} ({{ activity.agents.length }}) <small>{{ t('agent.jobReadOnly') }}</small>
      </div>
      <div v-for="job of activity.agents" :key="job.id" class="job" :data-state="job.state" data-child>
        <div class="job-row">
          <button class="job-toggle" :aria-expanded="selected.has(job.id)" :title="t('agent.jobConversation')+' / '+job.title" @click="toggle(job.id)">
            <LIcon :name="selected.has(job.id)?'chevronDown':'chevronRight'"/>
            <span class="mark"><LIcon v-if="job.state==='done'" name="check"/></span>
            <span class="job-name">{{ job.title }}</span>
            <small>{{ state(job.state) }}</small>
          </button>
          <LButton v-if="live&&job.state==='running'" variant="subtle" data-stop-job icon-only icon="close" :title="t('agent.jobStop')" :label="t('agent.jobStop')" @click="agent.stopJob(job.id)"/>
        </div>
        <small class="job-meta">
          <span v-if="live||job.ended">{{ duration(job) }} / </span>{{ t('agent.jobCalls',{count:job.calls}) }}
          <span v-if="job.current"> / {{ toolName(job.current) }}</span>
          <button v-if="!selected.has(job.id)" @click="toggle(job.id)">{{ t('agent.jobConversation') }}</button>
        </small>
        <div v-if="selected.has(job.id)" class="job-detail" data-child-log>
          <small>{{ job.parentId?t('agent.jobFollow'):t('agent.jobPrompt') }}</small>
          <div class="assignment">{{ job.prompt }}</div>
          <div v-for="(turn,i) in job.turns" :key="i" class="turn">
            <details v-if="turn.thinking" class="trace">
              <summary>{{ t('agent.thinking') }}</summary>
              <ReplyCode :text="turn.thinking" language="" :label="t('agent.thinking')" :pending="job.state==='running'&&i===job.turns.length-1" class="thinking-code"/>
            </details>
            <ReplyText v-if="turn.text" :text="turn.text" :agent="agent" :streaming="job.state==='running'&&i===job.turns.length-1"/>
            <details v-for="(call,k) in turn.calls" :key="k" class="trace">
              <summary><LIcon :name="call.ok?'check':'alert'"/> {{ toolName(call.name) }}</summary>
              <ReplyCode :text="pretty(call.input)" language="json" :label="t('agent.toolRequest')"/>
              <ReplyCode :text="pretty(call.output)" language="json" :label="t('agent.toolOutput')"/>
            </details>
          </div>
          <small v-if="job.truncated">{{ t('agent.truncatedOutput') }}</small>
          <ReplyText v-if="job.answer && !job.turns.at(-1)?.text.startsWith(job.answer)" :text="job.answer" :agent="agent" :streaming="false"/>
          <small v-if="job.error">{{ label(job.error) }}</small>
          <small>{{ t('agent.jobRequests',{count:job.requests}) }}<span v-if="job.usage"> / ↑ {{ job.usage.input }} ↓ {{ job.usage.output }}</span></small>
        </div>
      </div>
      <div v-if="activity.terminals.length" class="group-title">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m2 3 5 5-5 5m6-1h6"/></svg>
        {{ t('agent.jobTerminal') }} ({{ activity.terminals.length }})
      </div>
      <div v-for="job of activity.terminals" :key="job.id" class="job" :data-state="job.state" data-terminal>
        <div class="job-row">
          <button class="job-toggle" :aria-expanded="selected.has(job.id)" :title="job.title" @click="toggle(job.id)">
            <LIcon :name="selected.has(job.id)?'chevronDown':'chevronRight'"/>
            <span class="mark"><LIcon v-if="job.state==='done'" name="check"/></span>
            <code class="job-name">{{ job.title }}</code>
            <small>{{ state(job.state) }}</small>
          </button>
          <LButton v-if="live&&job.state==='running'" variant="subtle" data-stop-job icon-only icon="close" :title="t('agent.jobStop')" :label="t('agent.jobStop')" @click="agent.stopJob(job.id)"/>
        </div>
        <small class="job-meta"><span v-if="job.background">{{ t('agent.jobBackground') }} / </span>{{ duration(job) }}
          <span v-if="job.result"> / {{ t('agent.exitCode') }} {{ job.result.exitCode??'—' }}</span>
        </small>
        <div v-if="selected.has(job.id)" class="job-detail">
          <pre class="terminal-output">{{ job.title }}
{{ job.result?.stdout }}<span v-if="job.result?.stderr">{{ job.result.stderr }}</span>{{ job.error?label(job.error):'' }}</pre>
          <small v-if="job.result?.timedOut">{{ t('agent.timeout') }}</small>
          <small v-if="job.result?.truncated">{{ t('agent.truncatedOutput') }}</small>
          <pre v-if="job.result?.diagnostics">{{ JSON.stringify(job.result.diagnostics,null,2) }}</pre>
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped>
.run-work{min-width:0;font-size:12px;border:1px solid var(--l-line);border-radius:10px;background:color-mix(in srgb,var(--l-bg) 48%,var(--l-surface));padding:4px 6px;overflow-wrap:anywhere;transition:border-color 160ms var(--l-ease)}
.run-work button:not(.l-button){font:inherit;color:inherit;background:none;border:0;cursor:pointer;text-align:left;padding:0}
.work-head,.job-toggle,.job-row,.group-title,.tasks li{display:flex;align-items:center;gap:6px;min-width:0}
.work-head,.job-toggle{width:100%;min-height:27px;border-radius:7px;padding-inline:4px;transition:background-color 140ms var(--l-ease)}
.job-row{border-radius:7px;transition:background-color 140ms var(--l-ease)}
.job-row:hover{background:var(--wash)}
.run-work .work-head{position:sticky;top:-14px;z-index:1;background:color-mix(in srgb,var(--l-bg) 48%,var(--l-surface))}
.run-work .work-head:hover{background:var(--tint)}
.work-body,.job-detail{animation:work-reveal 180ms var(--ml-glide,cubic-bezier(0.22,1,0.36,1))}
@keyframes work-reveal{from{opacity:0;transform:translateY(-3px)}}
.work-head strong,.group-title{font-weight:560;letter-spacing:.01em}
.fraction{font-variant-numeric:tabular-nums;color:var(--muted);margin-right:5px}
.meter{flex:1;max-width:88px;height:4px;border-radius:4px;background:var(--l-line-strong);margin-left:auto;overflow:hidden}
.meter i{display:block;height:100%;border-radius:inherit;background:var(--l-accent);transition:width .24s var(--ml-glide,ease)}
.tasks{list-style:none;margin:2px 0;padding:0 5px}
.tasks li{align-items:baseline;padding:3px 0;gap:8px}
.tasks li>div{flex:1}
.tasks li[data-state=interrupted] .mark{border-style:dashed}
.tasks li[data-state=done]{color:var(--muted)}
.mark{width:12px;height:12px;border:1px solid var(--muted);border-radius:50%;flex-shrink:0;display:inline-grid;place-items:center;align-self:center;box-sizing:border-box}
[data-state=done] .mark{border:none;color:var(--l-accent)}
[data-state=running] .mark{border:2px solid var(--tint);border-right-color:var(--l-accent);border-top-color:var(--l-accent);animation:work-spin .9s linear infinite}
[data-state=blocked] .mark,[data-state=failed] .mark{border-color:var(--l-danger);color:var(--l-danger)}
[data-state=blocked] .mark:before,[data-state=failed] .mark:before{content:'!';font:bold 9px/1 sans-serif}
[data-state=cancelled] .mark:before{content:'−';line-height:9px}
@keyframes work-spin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.mark,.work-body,.job-detail{animation:none!important}.meter i,.run-work,.work-head,.job-toggle,.job-row{transition:none}}
.group-title{padding:6px 3px 2px;font-size:11px;color:var(--muted)}
.group-title small{margin-left:auto;font-weight:400}
.group-title svg{fill:none;stroke:currentColor;stroke-width:1.4;stroke-linecap:round}
.group-title svg,.work-head :deep(svg),.job-toggle :deep(svg),.mark :deep(svg),.trace :deep(svg){width:13px;height:13px;flex-shrink:0}
.job{padding:1px 0 5px}
.job-name{flex:1;min-width:0;text-overflow:ellipsis;overflow:hidden;white-space:nowrap}
.job-toggle small{margin:0 5px}
.job-meta{margin-left:19px;padding-left:8px;border-left:1px solid var(--l-line-strong);font-variant-numeric:tabular-nums}
.run-work .job-meta button{margin-left:8px;color:var(--l-accent)}
.job-detail{margin:0 1px 0 19px;padding:6px 6px 4px 9px;border-left:1px solid var(--l-line-strong);user-select:text;max-height:min(465px,50vh);overflow:auto;overscroll-behavior:contain}
.assignment{background:var(--tint);border-radius:5px;padding:6px 8px;margin:2px 0 8px;white-space:pre-wrap}
.job-detail pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--l-bg);padding:7px;border-radius:4px;max-height:190px;overflow:auto;font:11px/1.6 var(--l-mono);margin:3px 0}
.job-detail .terminal-output{background:#171b23;color:#d8e1eb}
.terminal-output span{color:#ffb5ab}
.trace summary{font-size:11px}
.trace summary :deep(svg){vertical-align:middle}
</style>
