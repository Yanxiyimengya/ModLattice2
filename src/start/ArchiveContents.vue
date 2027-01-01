<script setup lang="ts">
import type { ArchiveChoice } from '../../electron/platforms/bedrock/archive';
import { versionNumber } from '../../electron/platforms/bedrock/compatibility/target';
import { projectTypes } from '../../electron/platforms/bedrock/projectTypes';
import { t } from '../../electron/i18n';
import { typeLabel } from './projects';

defineProps<{ entry:ArchiveChoice; target?:string }>();
</script>

<template>
  <section class="archive-contents" data-archive-contents>
    <div v-for="m in entry.members" :key="m.name">
      <b>{{ typeLabel(projectTypes[m.role]) }}</b> / <bdi>{{ m.name }}</bdi>
      <small v-if="m.id">{{ m.id }}</small>
      <small v-if="m.version || m.engine">
        <span v-if="m.version">{{ t('native.archiveVersion') }} {{ m.version }}</span>
        <span v-if="m.engine">{{ t(m.role==='world'?'native.archiveBase':'native.archiveEngine') }} {{ m.engine }}</span>
      </small>
      <small class="warning" v-if="m.engine && target && versionNumber(m.engine)>versionNumber(target)">
        {{ t('native.archiveTooNew',{version:m.engine}) }}
      </small>
    </div>
    <small>{{ t('native.archiveFiles',{files:entry.files,bytes:entry.bytes}) }}</small>
    <slot/>
  </section>
</template>

<style scoped>
.archive-contents { border: 1px solid var(--l-line); border-radius: 6px; padding: 9px 12px; display:grid; gap:6px; overflow-wrap:anywhere; }
.archive-contents div { font-size:13px; min-width:0; }
.archive-contents small { display:flex; gap:4px 12px; flex-wrap:wrap; color:var(--l-text-2); font-size:12px; line-height:1.55; }
.archive-contents .warning { color:var(--l-accent-amber); }
</style>
