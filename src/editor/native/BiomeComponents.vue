<script setup lang="ts">
import {computed,ref} from 'vue';
import {LButton,LInput} from 'lattice-ui';
import {t} from '../../../electron/i18n';
import {context} from '../../../electron/platforms/bedrock/compatibility/target';
import {capability} from '../../../electron/platforms/bedrock/compatibility/bedrock';
import {supportsComponent} from '../../../electron/platforms/bedrock/componentContract';
import {inventory,tokens,matches,title} from '../../../electron/platforms/bedrock/discovery/native';
import {properties} from '../../../electron/platforms/bedrock/discovery/properties';
import {biomeTemplate} from '../../../electron/platforms/bedrock/discovery/templates';
import type {NativeEditor} from './editor';
import type {FieldHost} from '../entities/fieldHost';
import PropertyNode from '../entities/PropertyNode.vue';
const props=defineProps<{editor:NativeEditor}>();
const e=props.editor,query=ref('');
const host:FieldHost={
  get ctx(){return context(e.target,e.data?.data?.format_version)},
  get locked(){return e.locked},get catalog(){return e.catalog},
  set(path,value){e.edit(path,value,e.state?.version)}
};
const rows=computed(()=>{
  const kind=e.kind;
  if((kind!=='biome'&&kind!=='clientBiome')||!e.data?.root||
    !capability(host.ctx,kind==='biome'?'biome.custom':'clientBiome.document').allowed)return [];
  const root=e.data.root,platform=e.catalog.platforms?.find(r=>r.path===e.path)?.scope;
  return Object.keys(inventory[kind]).flatMap(id=>{
    if(kind==='clientBiome'?!['precipitation','ambient_sounds','dry_foliage_color'].includes(id):
      ['replace_biomes','tags','climate'].includes(id))return [];
    const key='minecraft:'+id,spec=properties(host.ctx,kind,key);
    if(!spec||spec.type==='opaque'||!matches(query.value,tokens(kind,key)))return [];
    const value=e.data?.body?.components?.[key],initial=biomeTemplate(host.ctx,kind,key);
    if(value===undefined&&(initial===undefined||kind==='biome'&&!supportsComponent('biome',key,platform)))return [];
    return [{key,spec,value,initial,name:title(kind,id),path:[root,'components',key]}];
  });
});
</script>
<template>
  <details v-if="rows.length||query" class="native-biome">
    <summary>{{ t('components.installed') }}</summary>
    <LInput v-model="query" :label="t('common.search')"/>
    <details v-for="r of rows" :key="r.key">
      <summary :title="r.key">{{ r.name }}</summary>
      <LButton v-if="r.value===undefined" :disabled="host.locked" icon="plus" @click="host.set(r.path,r.initial)">{{t('common.add')}}</LButton>
      <template v-else>
        <PropertyNode :host="host" :name="r.key" :component="r.key" :path="r.path" :spec="r.spec" :value="r.value" root/>
        <LButton :disabled="host.locked" variant="subtle" icon="trash" @click="host.set(r.path,undefined)">{{t('common.remove')}}</LButton>
      </template>
    </details>
  </details>
</template>
<style scoped>
.native-biome summary{cursor:pointer;padding:6px 0;overflow-wrap:anywhere;font-size:12px}
</style>
