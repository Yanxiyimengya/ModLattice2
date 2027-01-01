<script setup lang="ts">
import { computed } from 'vue';
import { t } from '../../../electron/i18n';
import { object, resourceJson } from '../../../electron/platforms/bedrock/bedrock';
import { compileClip } from '../../../electron/platforms/bedrock/animation';
const props = defineProps<{ source:string; initial?:string }>();
const clip = computed(() => {
  try {
    const json = resourceJson(props.source);
    const id = props.initial || Object.keys(json.animations)[0];
    if (object(json.animations[id])) return { id, ...compileClip(json.animations[id],json.format_version) };
  } catch { return; }
});
</script>
<template>
  <div class="summary">
    <template v-if="clip">
      <strong>{{ clip.id }}</strong>
      <small>{{ t('motion.seconds',{time:clip.duration}) }} / {{ t('assets.keyframes') }} × {{ clip.tracks.reduce((n, tr) => n+tr.keys.length,0) }}</small>
      <span v-for="tr in clip.tracks" :key="tr.bone + tr.channel">{{ tr.bone }} / {{ t(`assets.${tr.channel}`) }}</span>
    </template>
    <span v-else>{{ t('assets.badClip') }}</span>
  </div>
</template>
<style scoped>
.summary { padding:10px; display:grid; gap:6px; overflow:auto; max-height:220px; }
span { color:var(--l-text-2); }
</style>
