<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { LButton, LDialog, LIcon, LInput, LSelect, LTreePicker, type TreeNode } from 'lattice-ui';
import { t } from '../../../electron/i18n';
import { matcher, select, sources, type Indexed, type Origin, type Selection } from './selection';
import ResourceGrid from './ResourceGrid.vue';
import ResourceIcon from './ResourceIcon.vue';

const props=defineProps<{ provider:Selection; title:string; active?:string|null; types?:readonly string[];
  grid?:boolean; disabled?:boolean; searchLabel?:string }>();
const opened=defineModel<boolean>({required:true});
const emit=defineEmits<{choose:[id:string]}>();
const origin=ref(''),kind=ref(''),tag=ref(''),search=ref(''),hover=ref('');
const gallery=ref<{reset:()=>void;focusFirst:()=>void}>();
const expanded=ref<string[]>([...sources]);
const selected=ref<string|null>(null);
const rows=computed(()=>props.types?.length?props.provider.rows.filter(row=>props.types!.includes(row.type)):props.provider.rows);
const kinds=computed(()=>new Map(rows.value.map(r=>[r.kind,
  r.kind==='block'||r.kind==='item'||r.kind==='texture'||r.kind==='model'?t(`kind.${r.kind}`):r.type])));
const inventory=computed(()=>rows.value.some(r=>r.kind==='item'||r.kind==='block'));
const mixedKinds=computed(()=>kinds.value.size>1);
const galleryMode=ref(!!props.grid);
watch(galleryMode,()=>{search.value=hover.value='';});
const describe=(row:Indexed)=>[row.name!==row.id?row.name:'',row.id,
  mixedKinds.value?kinds.value.get(row.kind):'',inventory.value?t(`loot.${row.origin}`):'',row.packName].filter(Boolean).join(', ');
function queryFor(text:string) {
  const labels=new Map<string,string>([...sources.map(id=>[t(`loot.${id}`),id] as const),
    ...[...kinds.value].map(([id,label])=>[label,id] as const)]);
  return text.split(/\s+/).map(word=>labels.get(word)??word).join(' ');
}
const origins=computed(()=>sources.filter(o=>rows.value.some(r=>r.origin===o)));
const tags=computed(()=>[...new Set(rows.value.flatMap(row=>row.tags??[]))].sort());
const all=(label:string)=>({value:'',label});
const filters=computed(()=>[
  {key:'origin',label:t('picker.source'),value:origin,options:origins.value.map(value=>({value,label:t(`loot.${value}`)}))},
  {key:'kind',label:t('picker.kind'),value:kind,options:[...kinds.value].map(([value,label])=>({value,label}))},
  {key:'tag',label:t('recipe.tag'),value:tag,options:tags.value.map(value=>({value,label:value}))},
].filter(f=>f.options.length>(f.key==='tag'?0:1)));
const filtered=computed(()=>!origin.value && !kind.value && !tag.value && !search.value ? rows.value :
  select(rows.value,{origins:origin.value?[origin.value as Origin]:undefined,
    kinds:kind.value?[kind.value]:undefined,tag:tag.value},queryFor(search.value)));
const entries=computed(()=>{
  const ids=new Set<string>(), multiple=new Set<string>(sources);
  for(const row of rows.value) { if(ids.has(row.id)) multiple.add(row.id); ids.add(row.id); }
  return new Map(filtered.value.map(r=>[multiple.has(r.id)?r.key:r.id,r]));
});
const nodes=computed<TreeNode[]>(()=>{
  const groups=new Map(sources.map(source=>[source,[] as TreeNode[]]));
  for(const [id,row] of entries.value)groups.get(row.origin)!.push({id,label:row.name});
  return [...groups].filter(([,children])=>children.length).map(([id,children])=>({id,label:t(`loot.${id}`),children}));
});
const current=computed(()=>props.active ? props.provider.exact(props.active) : undefined);
const detail=computed(()=>{
  const row=hover.value?props.provider.exact(hover.value):current.value;
  return row ? describe(row) : '';
});
watch([origin,kind,tag,search],()=>{ gallery.value?.reset(); hover.value=''; });
watch(()=>props.provider,()=>{
  // An asynchronous thumbnail refresh should not discard a pending selection.
  if(origin.value&&!origins.value.includes(origin.value as Origin))origin.value='';
  if(kind.value&&!kinds.value.has(kind.value))kind.value='';
  if(tag.value&&!tags.value.includes(tag.value))tag.value='';
  if(selected.value&&!entries.value.has(selected.value))selected.value=null;
});
watch(opened,open=>{
  if (!open) return;
  origin.value=kind.value=tag.value=search.value=hover.value='';
  selected.value=current.value ? [...entries.value].find(([,r])=>r.key===current.value?.key)?.[0]??null : null;
},{immediate:true});
function valid(row?:Indexed) {
  return !!row && !props.disabled && props.provider.exact(row.id)?.key===row.key && !props.provider.validate?.(row);
}
const tileDisabled = (row:Indexed) => !valid(row);
const inventoryAttrs = (row:Indexed) => ({'data-id':row.id,'data-origin':row.origin,'data-kind':row.kind});
function choose(row?:Indexed) {
  if (!row || !valid(row)) return;
  emit('choose',row.id);
  opened.value=false;
}
const match=computed(()=>{
  const index=entries.value;
  let previous='',test=matcher('');
  return (node:TreeNode,query:string)=>{
    if(query!==previous){previous=query;test=matcher(queryFor(query));}
    const row=index.get(node.id);
    return !!row && test(row);
  };
});
function focusGrid() {
  gallery.value?.focusFirst();
}
</script>
<template>
  <LDialog v-if="galleryMode" v-model="opened" :title="title" class="resource-browser" :class="inventory?'inventory-picker':'texture-picker'">
    <div class="gallery">
      <div class="search-row">
      <LInput v-model="search" type="search" icon="search" :label="searchLabel??title" :placeholder="t('assets.search')"
              @keydown.down.prevent="focusGrid" @keydown.enter="filtered.length===1 && choose(filtered[0])"/>
      <LButton v-if="inventory" data-list-view icon="list" icon-only variant="subtle"
        :label="t('picker.list')" :title="t('picker.list')" @click="galleryMode=false"/>
      <slot name="tools"/>
      </div>
      <div v-if="filters.length" class="filters">
        <LSelect v-for="f in filters" :key="f.key" v-model="f.value.value" :data-filter="f.key"
          :options="[all(f.label),...f.options]" :label="f.label"/>
      </div>
      <ResourceGrid ref="gallery" :entries="filtered" :label="describe" :size="48"
        :tile-attrs="inventory ? inventoryAttrs : undefined"
        :active="current?.id" :disabled="tileDisabled" @hover="hover=$event" @choose="choose">
        <template #default="{row}">
          <ResourceIcon :item="row" eager/>
          <LIcon v-if="mixedKinds && row.kind==='block'" class="block-marker" name="vector3"/>
        </template>
        <template #empty>{{ t('loot.noMatch') }}</template>
      </ResourceGrid>
      <slot name="feedback"/>
      <code :title="detail||undefined" :innerText="detail"/>
    </div>
  </LDialog>
  <LTreePicker v-else v-model="opened" v-model:expanded="expanded" v-model:selected="selected"
    class="resource-browser loot-picker" :nodes="nodes" :title="title" :match="match" :can-add="node=>valid(entries.get(node.id))"
    :cancel-label="t('common.cancel')" :add-label="t('common.confirm')" @add="choose(entries.get($event.id))">
    <template v-if="filters.length||inventory||$slots.tools" #filter>
      <div class="filters">
        <LSelect v-for="f in filters" :key="f.key" v-model="f.value.value" :data-filter="f.key"
          :options="[all(f.label),...f.options]" :label="f.label"/>
        <LButton v-if="inventory" variant="subtle" data-grid-view :title="t('picker.grid')" :label="t('picker.grid')" @click="galleryMode=true">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M1 1h5v5H1zM10 1h5v5h-5zM1 10h5v5H1zM10 10h5v5h-5z"/>
          </svg>
        </LButton>
        <slot name="tools"/>
      </div>
    </template>
    <template #empty>{{ t('loot.noMatch') }}</template>
    <template #icon="{node}"><LIcon v-if="node.children" name="folder"/><ResourceIcon v-else :item="entries.get(node.id)"/></template>
    <template #default="{node}">
      <span class="resource-name" :class="{shadowed:!node.children && !valid(entries.get(node.id))}" :title="entries.get(node.id)?.id">{{ node.label }}</span>
    </template>
    <template #trailing="{node}">
      <small v-if="!node.children && (mixedKinds || entries.get(node.id)?.packName)">{{ [mixedKinds && kinds.get(entries.get(node.id)?.kind??''),entries.get(node.id)?.packName].filter(Boolean).join(', ') }}</small>
      <small v-else-if="entries.get(node.id)?.kind==='block' && entries.get(node.id)?.name!==entries.get(node.id)?.id"
        class="block-id" :title="entries.get(node.id)?.id">{{ entries.get(node.id)?.id.replace(/^minecraft:/,'') }}</small>
    </template>
    <template #description="{node}">
      <slot name="feedback"/>
      <template v-if="node && !node.children">
        <code>{{ entries.get(node.id)?.id }}</code>
        <small v-if="!valid(entries.get(node.id))">{{ t('picker.ambiguous') }}</small>
      </template>
      <template v-else>{{ node?.label }}</template>
    </template>
  </LTreePicker>
</template>
<style scoped>
.loot-picker { width: min(clamp(440px, 46vw, 720px), calc(100vw - var(--l-dialog-margin) * 2)); }
.block-marker { position:absolute; bottom:1px; right:1px; width:13px; height:13px; color:var(--l-text); background:var(--canvas); border-radius:3px; }
.inventory-picker,.texture-picker { width: var(--l-dialog-lg); }
.gallery { display:flex; flex-direction:column; height:clamp(260px,56dvh,620px); gap:10px; }
.search-row { display:flex; align-items:center; gap:6px }
.search-row > :first-child { flex:1; min-width:0 }
.gallery code,small { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; color:var(--l-text-2); }
.gallery code { min-height:17px; }
.filters { display:flex; width:100%; gap:6px; --l-control-h:26px; }
.block-id { font:11px var(--l-mono); max-width:min(32vw,260px); }
.filters [data-grid-view] { margin-inline-start:auto; }
.filters :deep(.l-select) { flex:1; min-width:0; }
.resource-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.shadowed { color:var(--l-text-2); text-decoration:line-through; }
code { font:12px var(--l-mono); overflow-wrap:anywhere; }
small { font-size:11px; max-width:160px; }
code + small { margin-inline-start:8px; }
</style>
