<script setup lang="ts">
import { computed, ref } from 'vue';
import { LIcon } from 'lattice-ui';
import { t } from '../../electron/i18n';
import type { Agent } from './useAgent';
import { parseReply, replySummary, type Block } from './markdown';
import ReplyBlock from './ReplyBlock';
import './reply.css';

const props = defineProps<{ text: string; streaming: boolean; agent: Agent }>();
const blocks = computed<Block[]>(previous => parseReply(props.text, props.streaming, previous));
const folded = ref(false);
const summary = computed(() => {
  if (props.streaming || (props.text.length < 600 && blocks.value.length < 8 && props.text.split('\n').length < 16)) return;
  const result = replySummary(blocks.value);
  if (result.excerpt || result.counts) return result;
});
</script>
<template>
  <div class="reply-text">
    <button v-if="summary" type="button" class="reply-summary" :aria-expanded="!folded" @click="folded = !folded">
      <LIcon :name="folded ? 'chevronRight' : 'chevronDown'" />
      {{ t(folded ? 'agent.expandReply' : 'agent.collapseReply') }}
      <span>{{ summary.counts }}</span>
    </button>
    <p v-if="summary?.excerpt && folded" class="reply-excerpt">{{ summary.excerpt }}</p>
    <div v-show="!summary || !folded" class="reply-body">
      <ReplyBlock v-for="(block, index) in blocks" :key="index" :block="block" :agent="agent"
        :pending="streaming && index === blocks.length - 1" />
      <div v-if="!blocks.length" class="reply-literal">{{ text }}</div>
    </div>
  </div>
</template>
