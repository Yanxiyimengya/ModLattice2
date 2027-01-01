<script setup lang="ts">
import { LButton } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import type { Definition } from '../../../electron/composition/tree';
import Glyph from '../composition/Glyph.vue';
defineProps<{ definition:Definition }>();
const browsing = defineModel<boolean>({ required:true });
</script>
<template>
  <div class="modes">
    <LButton variant="subtle" :aria-pressed="!browsing" :label="t('loot.workspace')" @click="browsing=false">
      <Glyph :definition="definition"/>{{ t('loot.contents') }}
    </LButton>
    <LButton variant="subtle" :aria-pressed="browsing" :label="t('loot.resources')" @click="browsing=true">{{ t('loot.resources') }}</LButton>
  </div>
</template>
<style scoped>
.modes { position:relative; display:grid; grid-template-columns:1fr 1fr; gap:4px; --l-control-h:24px; margin:0 6px 7px; }
.modes::before {
  content:''; position:absolute; inset:0 auto 0 0; width:calc(50% - 2px); border-radius:var(--l-control-radius);
  background:var(--l-accent-soft); transition:translate var(--l-motion) var(--l-ease);
}
.modes:has(:last-child[aria-pressed=true])::before { translate:calc(100% + 4px) 0; }
.modes .l-button { position:relative; min-width:0; padding-inline:3px; gap:4px; font-size:12px; color:var(--l-text-2); }
.modes [aria-pressed=true] { color:var(--l-accent); background:transparent; }
.modes .piece-glyph { height:14px; width:14px; color:currentColor; }
@container pieces (width < 530px) { .modes .piece-glyph { display:none; } }
</style>
