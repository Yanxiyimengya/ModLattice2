<script setup lang="ts">
import {computed} from 'vue';
import {LButton} from 'lattice-ui';
import {t} from '../../electron/i18n';
import type {ApiEntry} from '../../electron/application/scriptHelp';
import {differences,extension,matchesPlatform,usage,type Index,type ReferenceContext} from './model';
import CodeSample from './CodeSample.vue';

const props=defineProps<{api:ApiEntry;index:Index;context:ReferenceContext}>();
const emit=defineEmits<{jump:[id:string]}>();
const members=computed(()=>props.index.members(props.api.id));
const lessons=computed(()=>props.index.refs.get(props.api.id)??[]);
const types=computed(()=>[...new Set([props.api.returns,...props.api.params?.map(p=>p.type)??[]]
  .flatMap(s=>s?.match(/\b[A-Z]\w+\b/g)??[]))].filter(id=>id!==props.api.id&&props.index.byKey.has(id)));
const cross=computed(()=>props.context.scope&&props.api.java!=='context'&&
  !matchesPlatform(props.api,props.context.scope==='common'?'shared':props.context.scope==='bedrock'?'native':'java'));
const snippet=computed(()=>usage(props.api));
const javaName=computed(()=>props.api.java==='mapped'?'Fabric · Forge · NeoForge':t(`reference.${props.api.java}`));
</script>
<template>
  <div class="api-detail" :data-api="api.id">
    <div class="crumb">
      <code>{{ api.module }}</code>
      <LButton v-if="api.owner" variant="subtle" icon="chevronRight" @click="emit('jump',api.owner)">{{ api.owner }}</LButton>
      <span v-if="api.deprecated" class="warning">{{ t('reference.deprecated') }}</span>
    </div>
    <h2>{{ api.id }}</h2>
    <div class="tags">
      <span v-if="!extension(api)">{{ t('reference.native') }}</span>
      <span :class="{supported:api.java==='mapped'}">{{ javaName }}</span>
      <span v-if="api.kind==='property'&&api.writable!==undefined">{{ t('reference.java') }} · {{ t(api.writable?'reference.writable':'reference.readonly') }}</span>
      <span v-if="api.cancel!==undefined">{{ t(api.cancel?'reference.cancel':'reference.noCancel') }}</span>
    </div>
    <div v-if="cross" class="warning">{{ t('reference.cross') }}</div>
    <CodeSample :source="api.signature"/>
    <p v-if="api.description">{{ api.description }}</p>
    <div class="links">
      <LButton v-if="api.base&&index.resolve(api.base)" variant="subtle" icon="link" @click="emit('jump',api.base)">{{ t('reference.inherit') }} {{ api.base }}</LButton>
      <LButton v-for="id in types" :key="id" variant="subtle" icon="link" @click="emit('jump',id)">{{ id }}</LButton>
    </div>
    <template v-if="api.params?.length">
      <h3>{{ t('reference.params') }}</h3>
      <div class="param" v-for="(param,i) in api.params" :key="param.name">
        <div><code>{{ param.name }}{{ param.optional?'?':'' }}</code>
          <small>{{ t(param.optional?'reference.optional':'reference.required') }}</small>
          <small v-if="api.maxArgs!==undefined&&i>=api.maxArgs" class="warning">{{ t('reference.missing') }}</small>
        </div>
        <div><code>{{ param.type }}</code><p v-if="param.description">{{ param.description }}</p></div>
      </div>
    </template>
    <p v-if="api.returns&&api.kind==='method'">{{ t('reference.returns') }}　<code>{{ api.returns }}</code></p>
    <section class="delta">
      <h3>{{ t('reference.differences') }}</h3>
      <p v-if="api.maxArgs!==undefined&&api.params&&api.params.length>api.maxArgs">{{ t('reference.limit',{count:api.maxArgs}) }}</p>
      <p v-if="api.options?.length">{{ t('reference.options') }}　<code>{{ api.options.join(', ') }}</code></p>
      <p v-if="api.fields?.length">{{ t('reference.fields') }}　<code>{{ api.fields.join(', ') }}</code></p>
      <p v-for="note in differences(api)" :key="note">{{ note }}</p>
    </section>
    <template v-if="lessons.length">
      <h3>{{ t('reference.examples') }}</h3>
      <div class="links"><LButton v-for="row in lessons" :key="row.key" icon="file" variant="subtle" @click="emit('jump',row.key)">{{ row.title }}</LButton></div>
    </template>
    <template v-if="snippet">
      <h3>{{ t('reference.usage') }}</h3>
      <CodeSample :source="snippet"/>
    </template>
    <template v-if="members.length">
      <h3>{{ t('reference.members') }} · {{ members.length }}</h3>
      <button v-for="row in members" :key="row.key" class="member" @click="emit('jump',row.key)">
        <code>{{ row.api?.signature }}</code>
        <small v-if="row.api">{{ t(`reference.${row.api.java}`) }}</small>
      </button>
    </template>
    <template v-if="api.example">
      <h3>{{ t('reference.sdkExample') }}</h3>
      <CodeSample :source="api.example"/>
    </template>
  </div>
</template>
<style scoped>
.api-detail{font-size:13px;user-select:text;overflow-wrap:anywhere;}
.crumb,.tags,.links {display:flex;align-items:center;flex-wrap:wrap;gap:6px;}
.crumb code{color:var(--l-muted);}
.crumb button,.links button{color:var(--l-accent);max-width:100%;white-space:normal;text-align:left;}
h2{font:600 22px/1.4 Consolas,monospace;color:var(--l-text);margin:9px 0;}
h3{font-size:14px;color:var(--l-text);margin:19px 0 7px;}
p{margin:5px 0 8px;line-height:1.65;}
code{font:13px/1.55 Consolas,monospace;color:var(--l-text);}
.tags{margin:8px 0 14px;}
.tags span{background:var(--l-bg);border-radius:5px;padding:2px 8px;font-size:12px;}
.tags .supported{color:var(--l-accent-teal);background:color-mix(in srgb,var(--l-accent-teal) 10%,transparent);}
.warning{color:var(--l-accent-amber);}
.param,.member{display:grid;gap:10px;padding:8px 0;border-bottom:1px solid var(--l-line);}
.param{grid-template-columns:minmax(78px,25%) minmax(0,1fr);}
.param small{display:block;color:var(--l-muted);}
.param .warning{color:var(--l-accent-amber);}
.param p{margin:3px 0;color:var(--l-text-2);}
.param>div:first-child code{color:var(--l-accent);}
.member{grid-template-columns:minmax(0,1fr) auto;width:100%;text-align:left;align-items:center;}
.member small{color:var(--l-muted);}
.member:hover code{color:var(--l-accent);}
.delta{border-left:2px solid var(--l-accent);padding-left:12px;margin:16px 0;}
.delta h3{margin:0;}
</style>
