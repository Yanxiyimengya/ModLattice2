<script setup lang="ts">
import { computed } from 'vue';
import { t } from '../../../electron/i18n';
import type { PackagePart } from '../../../electron/platforms/bedrock/compatibility/report';

const props=defineProps<{parts?:unknown}>();
const roles={behavior:'native.outBp',resource:'native.outRp',world:'native.outWorld',template:'native.outTemplate'} as const;
const list=computed<PackagePart[]>(()=>Array.isArray(props.parts) ? props.parts.filter(part=>part &&
  Object.hasOwn(roles,part.role) && Number.isSafeInteger(part.files) && Number.isSafeInteger(part.bytes)).slice(0,2):[]);
const size=(n:number)=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(2)+' MiB';
</script>

<template>
  <div v-if="list.length" class="package-parts">
    <div v-for="p in list" :key="p.role" :data-pack-part="p.role">
      <div><strong>{{ t(roles[p.role]) }}</strong><span>{{ t('native.outFiles',{count:p.files}) }} / {{ size(p.bytes) }}</span></div>
      <div v-if="p.packId" data-pack-member-id>{{ t('native.worldExportPack') }} <code>{{ p.packId }}</code></div>
      <div>
        <span v-if="p.version">{{ t('native.outVersion',{version:p.version}) }}</span>
        <span v-if="p.engine">{{ t(p.role==='template'?'native.outBase':'native.outEngine',{version:p.engine}) }}</span>
        <span v-if="p.minimum">{{ t('native.outEngine',{version:p.minimum}) }}</span>
        <span v-if="p.generated">{{ t('native.outGenerated') }}</span>
        <span v-if="p.randomSeed" data-pack-random>{{ t('native.outRandomSeed') }}</span>
        <span v-if="p.omittedWorldFiles">{{ t('native.outOmittedDb',{count:p.omittedWorldFiles}) }}</span>
        <span v-if="p.dependencies">{{ t('native.outDependencies',{count:p.dependencies}) }}</span>
        <span v-if="p.embedded!==undefined">{{ t('native.outEmbedded',{count:p.embedded}) }}</span>
        <span v-if="p.opened">{{ t('native.outOpened',{version:p.opened}) }}</span>
      </div>
      <div v-if="p.scripts||p.scriptApi">
        <span v-if="p.scriptApi">{{ '@minecraft/server '+p.scriptApi }}</span>
        <span v-if="p.scripts">{{ t('native.outScripts',{count:p.scripts,compiled:p.compiled??0}) }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.package-parts { display:grid; min-width:0; gap:5px; margin:4px 0; font-size:12px; line-height:1.6; }
.package-parts > div { border:1px solid var(--l-line); padding:7px 10px; border-radius:7px; color:var(--l-text-2); overflow-wrap:anywhere; }
.package-parts > div > div { display:flex; flex-wrap:wrap; align-items:baseline; column-gap:12px; }
.package-parts > div > div:first-child { justify-content:space-between; font-variant-numeric:tabular-nums; }
.package-parts code { user-select:text; white-space:normal; overflow-wrap:anywhere; min-width:0; }
.package-parts strong { font-weight:600; color:var(--l-text); }
</style>
