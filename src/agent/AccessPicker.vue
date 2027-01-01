<script setup lang="ts">
import type { Agent } from './useAgent';
import { LIcon } from 'lattice-ui';
import { t } from '../../electron/i18n';
import { label } from './labels';
import ComposerMenu from './ComposerMenu.vue';

const { agent: a, disabled, active } = defineProps<{ agent: Agent; disabled: boolean; active: boolean }>();
const policies = ['onDemand', 'autoReview', 'full'] as const;
</script>
<template>
  <ComposerMenu data-permission :disabled="disabled" :active="active" :context="a.thread" :label="t('agent.permission')"
                :title="t('agent.permission') + ' / ' + label(a.permission + 'Scope')">
    <template #trigger>
      <svg viewBox="0 0 20 20" aria-hidden="true" :class="{ unlocked: a.permission === 'full' }">
        <path v-if="a.permission === 'readOnly'" d="M6 8V6a4 4 0 0 1 8 0v2M4 8h12v9H4zM10 12v2" />
        <path v-else-if="a.permission === 'onDemand'" d="m10 2 7 3v5c0 3.4-3.3 6.4-7 8-3.7-1.6-7-4.6-7-8V5zM10 6.8v3.6M10 13.4h.01" />
        <path v-else-if="a.permission === 'full'" d="m10 2 7 3v5c0 3.4-3.3 6.4-7 8-3.7-1.6-7-4.6-7-8V5zM10.7 6.2 8 10.2h2.4L9.3 14l3.2-4.2h-2.3z" />
        <path v-else d="m10 2 7 3v5c0 3.4-3.3 6.4-7 8-3.7-1.6-7-4.6-7-8V5zM7 10l2 2 4-4" />
      </svg>
      <span :class="{ rose: a.permission === 'full' }">{{ label(a.permission) }}</span>
      <LIcon name="chevronDown" class="trigger-chevron" />
    </template>
    <template #default="{ close }">
      <div class="policy-head">
        <strong>{{ t('agent.permission') }}</strong>
        <button data-action="readOnly" type="button" :aria-pressed="a.permission === 'readOnly'"
          :title="label('readOnlyScope')" @click="a.permission = a.permission === 'readOnly' ? 'autoReview' : 'readOnly'; close()">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 8V6a4 4 0 0 1 8 0v2M4 8h12v9H4zM10 12v2" /></svg>
          {{ t('agent.readOnly') }}
        </button>
      </div>
      <div role="menu" :aria-label="t('agent.permission')">
        <button v-for="policy of policies" :key="policy" type="button" role="menuitemradio" :data-action="policy"
              :aria-checked="a.permission === policy" :title="label(policy + 'Scope')" @click="a.permission = policy; close()">
          <svg class="tier-icon" :class="{ unlocked: policy === 'full' }" viewBox="0 0 20 20" aria-hidden="true">
            <path v-if="policy === 'onDemand'" d="m10 2 7 3v5c0 3.4-3.3 6.4-7 8-3.7-1.6-7-4.6-7-8V5zM10 6.8v3.6M10 13.4h.01" />
            <path v-else-if="policy === 'full'" d="m10 2 7 3v5c0 3.4-3.3 6.4-7 8-3.7-1.6-7-4.6-7-8V5zM10.7 6.2 8 10.2h2.4L9.3 14l3.2-4.2h-2.3z" />
            <path v-else d="m10 2 7 3v5c0 3.4-3.3 6.4-7 8-3.7-1.6-7-4.6-7-8V5zM7 10l2 2 4-4" />
          </svg>
          <span class="choice-copy">
            <b :class="{ rose: policy === 'full' && a.permission === policy }">{{ label(policy) }}</b>
            <small>{{ label(policy + 'Note') }}</small>
          </span>
          <LIcon v-if="a.permission === policy" name="check" />
        </button>
      </div>
    </template>
  </ComposerMenu>
</template>
<style scoped>
svg { width: 14.5px; height: 14.5px; fill: none; stroke: currentColor; stroke-width: 1.55; stroke-linejoin: round; stroke-linecap: round; }
.tier-icon { margin-top: 2px; color: var(--muted); transition: color var(--l-fast) var(--l-ease), transform var(--l-fast) var(--l-ease); }
button[aria-checked=true] .tier-icon:not(.unlocked) { color: var(--l-accent); }
button:hover .tier-icon { transform: scale(1.06); }
.unlocked { color: #c84355; }
:root[data-theme=dark] .unlocked { color: #ffabae; }
.policy-head { display: flex; align-items: center; justify-content: space-between; color: var(--muted); font-size: 12px; padding: 2px 4px 5px 9px; }
.policy-head strong { font-weight: 550; }
.ml-agent .policy-head button[aria-pressed=true] { color: var(--l-accent); background: var(--tint); }
</style>
