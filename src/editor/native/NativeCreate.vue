<script setup lang="ts">
import {generatorOptions} from './generatorOptions';
import type {Mode} from '../../../electron/worldgen/terrain';
import ResourceInput from '../resources/ResourceInput.vue';
import {computed,nextTick,ref,shallowRef,watch} from 'vue';
import {LButton,LDialog,LInput,LNumber,LSelect,LSwitch,LSegmentedControl} from 'lattice-ui';
import {platformOptions} from '../platformOptions';
import type {Scope} from '../../../electron/application/itemTargets';
import {t,display,failure,type Text} from '../../../electron/i18n';
import {createContent,documentJson,plugin,resourceDecision,type Catalog,type CreateInput} from '../../../electron/platforms/bedrock/bedrock';
import {capability} from '../../../electron/platforms/bedrock/compatibility/bedrock';
import {inspectNative} from '../../../electron/platforms/bedrock/compatibility/inspect';
import {featureTypes,groups,namedIds,nativeKinds,profile,type NativeKind,type Family,type FeatureType} from '../../../electron/platforms/bedrock/native/registry';
import {ruleDefaults} from '../../../electron/platforms/bedrock/native/features';
import {bindingType,nativePath,optionalBinding} from '../../../electron/platforms/bedrock/native/presets';
import {needsProcessor,voidDimensions} from '../../../electron/platforms/bedrock/native/registry';
import {customDimension,supportsDimensions} from '../../../electron/platforms/bedrock/native/dimension';
import {identifyNative} from '../../../electron/platforms/bedrock/native/import';
import {originalInfo,originalFile,originalLeaf,describeOriginal,type OriginalInfo,type OriginalInput} from '../../../electron/platforms/bedrock/native/original';
import {motionKind} from '../../../electron/platforms/bedrock/animation/classify';
import {isController} from '../../../electron/platforms/bedrock/compatibility/resources';
import {validateDocument} from '../../../electron/platforms/bedrock/compatibility/write';
import {newStructureSize,structureBlock,structureBytes} from '../../../electron/platforms/bedrock/native/structureView';
import type {Document} from '../documents';
import {errorMessage,type Project} from '../../start/projects';
import {useNativePicker} from './resources';
import {asUrl} from '../imports';

const nativePicker=useNativePicker();
const props=defineProps<{project:Project;catalog:Catalog;session:string;files:Document[];ready:(path:string)=>Promise<void>;platformFilter?:Scope|''}>();
const creationScope=ref<Scope>('bedrock');
const visible=ref(false),busy=ref(false),importing=ref(false);
const form=ref<HTMLFormElement>(),picker=ref<HTMLInputElement>();
const kind=ref<NativeKind>('feature'),family=ref<Family>('terrain'),feature=ref<FeatureType>('ore_feature');
const biomeTag=ref<string>();
const displayName=ref('');
const id=ref(''),binding=ref(''),size=ref<[number,number,number]>([3,1,3]);
const file=shallowRef<{name:string;source?:string;structureData?:string;fixed?:boolean;original?:OriginalInfo;empty?:boolean}>();
const emptyLoot=ref(false);
const packChoice=ref(''),stem=ref('');
const packs=computed(()=>['bp','rp'].filter(side=>props.catalog.roots[side as 'bp'|'rp']!==undefined)
  .map(value=>({value,label:value.toUpperCase()})));
const original=computed(()=>{
  const row=file.value?.original;
  if (!row?.needsPack || !packChoice.value) return row;
  const pack=packChoice.value==='bp'?'bp':'rp';
  const kind=motionKind(isController(row.kind),pack);
  return {...row,needsPack:false,kind,resource:kind,pack} as OriginalInfo;
});
const originalLabel=computed(()=>{
  const row=original.value;
  if (!row) return '';
  if (row.kind==='spawnRules') return t('native.importSpawn');
  if (row.kind==='clientEntity') return t('native.importClient');
  if (row.kind==='attachable') return t('native.importAttachable');
  if (row.kind==='renderController') return t('native.importRender');
  return plugin(row.resource).label;
});
const originalInput=computed<OriginalInput|undefined>(()=>original.value && file.value?.source?{
  kind:original.value.kind,stem:stem.value,source:file.value.source,virtualParent:parent,displayName:displayName.value.trim(),
}:undefined);
const error=ref<Text>('');
let parent:string|undefined,request=0;
const available=computed(()=>nativeKinds.filter(k=>props.catalog.roots[profile(k).pack]!==undefined));
const families=computed(()=>groups.filter(g=>available.value.some(k=>profile(k).family===g))
  .map(value=>({value,label:t(`native.${value}`)})));
const options=computed(()=>available.value.filter(k=>profile(k).family===family.value)
  .map(value=>({value,label:plugin(value).label})));
const variants=computed(()=>featureTypes.filter(type=>capability(props.project,'feature.'+type).allowed)
  .map(value=>({value,label:t(`features.${value}`)+' / '+value})));
const info=computed(()=>profile(kind.value));
const uiImages=computed(()=>props.catalog.objects.flatMap(e=>{
  const path=e.path.slice(props.catalog.roots.rp?.length??0);
  if(e.kind!=='texture'||e.subpack||!/^textures\/ui\/.+\.png$/i.test(path))return [];
  return [{value:path.slice('textures/ui/'.length,-4),label:e.editorName??path,path:e.path}];
}));
const ns=computed(()=>(props.project.namespace||'studio')+':');
const bounds=ref<[number,number]>([-64,320]);
const heights=computed(()=>[t('native.voidMin'),t('native.dimExclusive')]);
const dimension=ref('');
const generator=ref<Mode|'void'>('hills');
watch(creationScope,scope=>{if(scope!=='java'&&generator.value==='noise')generator.value='hills';});
const custom=computed(()=>kind.value==='dimension' && (importing.value?customDimension(id.value):dimension.value==='custom'));
const dimensions=computed(()=>[...supportsDimensions(props.project)?[{value:'custom',label:t('native.dimCustom')}]:[],
  ...voidDimensions.map((value,i)=>({
  value,label:[t('native.voidOverworld'),t('native.voidNether'),t('native.voidEnd')][i]+' / '+value
}))]);
function selectDimension(value:string) {
  dimension.value=value;
  id.value=value==='custom'?ns.value:value;
  binding.value='';
  bounds.value=[-64,320];
}
const named=computed(()=>['description','structure','preset','categories'].includes(info.value.id));
const idLabel=computed(()=>t(named.value?'native.fullId':'native.fileId'));
const gate=computed(()=>resourceDecision(props.project,kind.value));
const required=computed(()=>bindingType(kind.value,feature.value));
const link=computed(()=>importing.value || kind.value==='dimension' && !custom.value?undefined:
  required.value??optionalBinding(kind.value,feature.value));
const local=computed(()=>link.value&&nativePicker(props.catalog,link.value,undefined,
  kind.value==='feature'&&feature.value==='multi_block_feature'?'fixed':kind.value==='biome'?'replacement':undefined));
const processor=ref('');
const processors=computed(()=>kind.value==='templatePool'&&!importing.value?nativePicker(props.catalog,'processorList'):undefined);
const rule=computed(()=>kind.value==='featureRule'&&!importing.value?ruleDefaults(props.catalog.objects,binding.value.trim()):undefined);
const linkLabel=computed(()=>custom.value?t('native.dimBiome'):t('native.binding',{kind:link.value==='sound'?t('native.sound'):link.value?plugin(link.value).label:''}));
const dest=computed(()=>{
  if (importing.value && !file.value) return '';
  if (original.value) {
    const root=props.catalog.roots[original.value.pack];
    if (root===undefined) return '';
    try {return root+originalFile(original.value,stem.value,props.project)}
    catch {return ''}
  }
  try {return props.catalog.roots[info.value.pack]!+nativePath(kind.value,id.value,props.project.version,importing.value)}
  catch {return ''}
});
const existing=computed(()=>props.catalog.objects.find(e=>e.path.toLowerCase()===dest.value.toLowerCase() ||
  !original.value && !!info.value.file && e.kind===kind.value));
const scoped=computed(()=>!importing.value&&props.catalog.platforms!==undefined&&(kind.value==='biome'||custom.value));
const input=computed<CreateInput>(()=>({
  ...(scoped.value?{creationScope:creationScope.value}:{}),
  name:displayName.value.trim(),kind:kind.value,language:'js',virtualParent:parent,id:id.value,
  ...(importing.value?{source:file.value?.source,structureData:file.value?.structureData}:{
    ...(biomeTag.value?{biomeTag:biomeTag.value}:{}),
    binding:binding.value.trim()||undefined,feature:kind.value==='feature'?feature.value:undefined,
    processor:processors.value?processor.value.trim()||undefined:undefined,
    structureSize:kind.value==='structure'?[...size.value] as [number,number,number]:undefined,
    generator:custom.value&&!importing.value&&generator.value!=='void'?generator.value:undefined,
    dimensionBounds:custom.value || kind.value==='dimension' && id.value==='minecraft:overworld'?[...bounds.value] as [number,number]:undefined,
  }),
}));
const problem=computed(()=>{
  if (importing.value && !file.value) return '';
  if (original.value && originalInput.value) {
    if (file.value?.empty && !emptyLoot.value) return t('native.importEmptyCheck');
    if (original.value.needsPack) return t('native.importChoose');
    try {
      const plan=describeOriginal(originalInput.value,props.project,props.catalog);
      validateDocument(plan.info.resource,plan.value,props.project,undefined,props.catalog.behaviorEngine,plan.local);
      if (plan.info.names.length) for(const doc of props.files) {
        if (!doc.model || !doc.dirty) continue;
        try {
          const other=originalInfo(doc.model.getValue(),plan.info.kind);
          if(other && other.names.some(name=>plan.info.names.includes(name))) return t('native.overlayDuplicate');
        } catch { /* A different kind or an incomplete draft. */ }
      }
      return '';
    } catch (reason) {return display(errorMessage(reason))}
  }
  if (!gate.value.allowed) return gate.value.reason?display(gate.value.reason):t('errors.target');
  if (!id.value || id.value===ns.value) return '';
  if (existing.value) return t('studio.duplicate');
  if (custom.value && !customDimension(id.value)) return t('native.dimId');
  if (props.catalog.objects.some(e=>e.kind===kind.value && e.nativeIds?.includes(id.value) && kind.value!=='dialogue'))
    return t('studio.duplicate');
  if (named.value) for (const doc of props.files) {
    if (!doc.dirty || !doc.model || !props.catalog.objects.some(e=>e.kind===kind.value && e.path===doc.path)) continue;
    try {
      const parsed=documentJson(doc.path,doc.model.getValue());
      if (namedIds(kind.value,parsed,doc.path.slice(props.catalog.roots[info.value.pack]!.length)).includes(id.value))
        return t('native.overlayDuplicate');
    } catch { /* A malformed draft has no reliable identifier. */ }
  }
  try {
    nativePath(kind.value,id.value,props.project.version,importing.value);
    if (kind.value==='structure') {
      if (!importing.value && !newStructureSize(size.value)) return t('native.nbtSize');
      if (binding.value && !structureBlock(binding.value)) return t('native.nbtName');
    } else {
      const doc=createContent(input.value,props.project,props.catalog.objects);
      if (kind.value!=='function') {
        const issue=inspectNative(kind.value,documentJson(doc.path,doc.text),props.project,
          props.catalog.behaviorEngine,doc.path,props.catalog.objects).find(i=>i.level==='error');
        if (issue) return issue.path.join('.')+' / '+display(issue.message);
      }
    }
  } catch (reason) {return display(errorMessage(reason))}
  return '';
});
const canSubmit=computed(()=>!!dest.value && !problem.value && !busy.value && (!importing.value || !!file.value));
function choose(k:NativeKind) {
  biomeTag.value=undefined;
  kind.value=k;
  family.value=profile(k).family;
  feature.value='ore_feature';
  error.value='';
  id.value=named.value?ns.value:info.value.file?k:'';
  if (k==='dimension') {
    selectDimension(supportsDimensions(props.project)?'custom':
      voidDimensions.find(key=>!props.catalog.objects.some(e=>e.kind===k && e.id===key))??voidDimensions[0]);
  }
  binding.value='';
  processor.value='';
}
function group(g:Family) {
  family.value=g;
  choose(options.value.find(o=>resourceDecision(props.project,o.value).allowed)?.value??options.value[0].value);
}
async function show(groupOrKind:Family|NativeKind|'import',folder?:string,target?:string,fog?:string,tag?:string) {
  if (busy.value || !available.value.length) return;
  request++;
  importing.value=groupOrKind==='import';
  generator.value='hills';
  creationScope.value=props.platformFilter||props.project.defaultScope||'common';
  displayName.value='';
  file.value=undefined;
  size.value=[3,1,3];
  parent=folder;
  if (groupOrKind==='import') choose(available.value[0]);
  else if (groups.includes(groupOrKind as Family)) group(groupOrKind as Family);
  else choose(groupOrKind as NativeKind);
  if(tag&&kind.value==='featureRule')biomeTag.value=tag;
  if (target) {
    if (kind.value==='clientBiome'||kind.value==='biome'||kind.value==='uiTexture') {
      id.value=target;
      if(kind.value==='clientBiome' && fog) binding.value=fog;
    } else binding.value=target;
  }
  visible.value=true;
  await nextTick();
  if (!importing.value) {
    const field=form.value?.querySelector<HTMLInputElement>('[data-native-id] input');
    field?.focus();
    field?.setSelectionRange(id.value.length,id.value.length);
  }
}
async function readImport(incoming?:File) {
  if (!incoming || busy.value) return;
  displayName.value='';
  file.value=undefined;
  error.value='';
  const key=++request;
  busy.value=true;
  try {
    const binary=/\.mcstructure$/i.test(incoming.name);
    const limit=binary?structureBytes:4*1024*1024;
    if (incoming.size>limit) throw failure('errors.fileLimit',{limit:limit/1024/1024});
    const source=binary?undefined:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await incoming.arrayBuffer());
    const structureData=binary?(await asUrl(incoming)).split(',')[1]:undefined;
    if (key!==request || !visible.value) return;
    if (source && /\.json$/i.test(incoming.name)) {
      let doc:OriginalInfo|undefined;
      try {doc=originalInfo(source,undefined,props.catalog.objects)}
      catch (reason) {
        // Detached JSON UI and atlas files can use a different comment policy.
        const message=errorMessage(reason);
        if (typeof message==='string' || message.key!=='errors.invalidJson') throw reason;
      }
      const [side,directory,...parts]=window.desktop.nativeAssetPath(incoming).split('/');
      const empty=!doc && /^\s*\{\s*\}\s*$/.test(source) && !/^(?:_global_variables|blocks|sounds)\.json$/i.test(incoming.name);
      if (empty) doc=originalInfo(source,'loot');
      if (doc) {
        emptyLoot.value=directory==='loot_tables';
        packChoice.value=side?/^(bp|behavior_pack)$/i.test(side)?'bp':'rp':packs.value.length===1?packs.value[0].value:'';
        const name=originalLeaf(incoming.name,doc);
        const folder=directory===doc.directory?parts.slice(0,-1).join('/'):doc.kind==='model'?'entity':'';
        stem.value=[folder,name].filter(Boolean).join('/');
        file.value={name:incoming.name,source,original:doc,empty};
        return;
      }
    }
    const parsed=identifyNative(incoming.name,source);
    if (!available.value.includes(parsed.kind)) throw failure('native.importConflict',{pack:profile(parsed.kind).pack.toUpperCase()});
    if (key!==request || !visible.value) return;
    choose(parsed.kind);
    id.value=parsed.identifier??(info.value.file?kind.value:(binary?ns.value:'')+parsed.stem);
    const copy=kind.value==='voxelShape' && !!parsed.identifier?.startsWith('minecraft:');
    if (copy) id.value=ns.value+parsed.identifier!.slice('minecraft:'.length);
    file.value={name:incoming.name,source,structureData,fixed:!!parsed.identifier&&!copy};
  } catch (e) {error.value=errorMessage(e)}
  finally {busy.value=false}
}
function pick() {
  if (!picker.value || busy.value) return;
  picker.value.value='';
  picker.value.click();
}
async function submit(open=false) {
  if (busy.value || !(open?existing.value:canSubmit.value)) return;
  busy.value=true;
  error.value='';
  try {
    const request={...input.value,...(kind.value==='biome'||kind.value==='clientBiome'?{biomeProject:true}:{})};
    const companion=!open&&!importing.value&&kind.value==='uiTexture'?uiImages.value.find(row=>row.value===id.value):undefined;
    if(companion){
      const {dimensions}=await window.desktop.readDocument(props.session,companion.path);
      if(dimensions){
        const {width,height}=dimensions;
        request.source=JSON.stringify({base_size:[width,height],nineslice_size:Math.min(3,Math.floor(Math.min(width,height)/2))},null,2)+'\n';
      }
    }
    const path=open?existing.value!.path:originalInput.value
      ?await window.desktop.importOriginal(props.session,originalInput.value)
      :await window.desktop.createContent(props.session,request);
    visible.value=false;
    await nextTick();
    await props.ready(path);
    file.value=undefined;
  } catch (reason) {error.value=errorMessage(reason);visible.value=true}
  finally {busy.value=false}
}
defineExpose({show,busy});
</script>

<template>
  <LDialog v-model="visible" class="native-create" :title="t(importing?'native.import':'native.create')" :close-on-backdrop="false">
    <form ref="form" data-native-create @submit.prevent="submit()">
      <LSegmentedControl v-if="scoped" data-create-scope v-model="creationScope" :options="platformOptions()" :label="t('studio.scope.platform')"/>
      <template v-if="importing">
        <input ref="picker" type="file" accept=".json,.mcfunction,.mcstructure" hidden @change="readImport(picker?.files?.[0])"/>
        <p>{{ file?t('native.imported',{name:file.name}):t('native.importNote') }}</p>
        <LButton icon="folder" :disabled="busy" @click="pick">{{ t(file?'native.replaceFile':'native.pick') }}</LButton>
        <strong v-if="file">{{ original?originalLabel:plugin(kind).label }}</strong>
      </template>
      <div v-else class="two">
        <label>{{ t('native.family') }}<LSelect data-native-family :label="t('native.family')" :options="families" :model-value="family" @update:model-value="group"/></label>
        <label>{{ t('native.type') }}<LSelect data-native-type :label="t('native.type')" :options="options" :model-value="kind" @update:model-value="choose"/></label>
      </div>
      <template v-if="original">
        <LSwitch v-if="file?.empty" v-model="emptyLoot" data-original-empty :label="t('native.importEmpty')"/>
        <label v-if="file?.original?.needsPack">{{ t('native.importPack') }}
          <LSelect data-original-pack v-model="packChoice" :label="t('native.importPack')" :options="[{value:'',label:t('native.importChoose')},...packs]"/>
        </label>
        <div v-if="original.names.length" class="destination">
          <span>{{ t('native.importCount',{count:original.names.length}) }} / {{ original.format }}</span>
          <code v-for="name in original.names.slice(0,4)" :key="name">{{ name }}</code>
        </div>
        <label>{{ t('native.importStem') }}
          <LInput v-model="stem" data-original-stem :label="t('native.importStem')"/>
        </label>
        <div class="destination">
          <span>{{ original.needsPack?'BP / RP':original.pack.toUpperCase() }} / {{ project.version }}</span>
          <code data-native-dest>{{ dest||original.directory+'/' }}</code>
        </div>
        <p>{{ t('native.importRaw') }}</p>
        <p v-if="original.related">{{ t('native.importRelated') }}</p>
        <p v-if="original.vanilla">{{ t('native.importExisting') }}</p>
        <p v-if="problem" role="alert">{{ problem }}</p>
      </template>
      <template v-else-if="!importing || file">
        <label v-if="kind==='feature' && !importing">{{ t('native.variant') }}
          <LSelect data-native-feature v-model="feature" :label="t('native.variant')" :options="variants" @update:model-value="binding=''"/>
        </label>
        <template v-if="kind==='dimension' && !importing">
          <label>{{ t('native.dimMode') }}
            <LSelect data-native-dimension :model-value="dimension" :options="dimensions" :label="t('native.dimMode')"
              @update:model-value="selectDimension"/>
          </label>
          <label v-if="custom">{{ idLabel }}
            <LInput data-native-id v-model="id" :label="idLabel" :invalid="!!id && !dest && id!==ns"/>
          </label>
          <label v-if="custom">{{ t('native.wg.generator') }}
            <LSelect v-model="generator" data-generator :options="generatorOptions(creationScope)" :label="t('native.wg.generator')"/>
          </label>
          <div v-if="custom || id==='minecraft:overworld'" class="two" data-native-bounds>
            <label v-for="(text,i) in heights" :key="text">{{ text }}
              <LNumber :label="text" :model-value="bounds[i]" :min="-512" :max="512" :precision="0" :step="16" @update:model-value="bounds[i]=$event"/>
            </label>
          </div>
        </template>
        <label v-else-if="!info.file || kind==='aimCategories'&&!importing">{{ kind==='aimCategories'?t('native.categoryId'):idLabel }}
          <LInput data-native-id v-model="id" :label="idLabel" :readonly="file?.fixed" :invalid="!!id && !dest && id!==ns"/>
        </label>
        <p v-if="info.file&&info.source!=='jsonUI'">{{ t('native.singleton') }}</p>
        <p v-else-if="file?.fixed&&info.source!=='jsonUI'">{{ t('native.idFromFile') }}</p>
        <p v-else-if="kind==='voxelShape'">{{ t(importing?'native.shapeCopy':'native.shapeHint') }}</p>
        <p v-else-if="kind==='feature' && feature==='ore_feature'">{{ t('native.placeHint') }}</p>
        <p v-else-if="kind==='clientBiome'">{{ t('native.clientHint') }}</p>
        <p v-else-if="kind==='textureSet'">{{ t('native.textureHint') }}</p>
        <template v-else-if="kind==='uiTexture'">
          <LSelect v-if="uiImages.length&&!importing" data-ui-companion :options="[{value:'',label:t('ui.companion')},...uiImages]"
            :label="t('ui.companion')" :model-value="id" @update:model-value="id=$event"/>
        </template>
        <p v-if="kind==='languageNames'">{{ t('native.localeNote') }}</p>
        <p v-if="kind==='musicDefinitions' && !importing">{{ t('native.musicGame') }}</p>
        <p v-if="kind==='soundEvents' && !importing">{{ t('native.globalSound') }}</p>
        <template v-if="kind==='structure' && !importing">
          <label>{{ t('native.structureSize') }}
            <span class="three"><LNumber v-for="(axis,i) in ['X','Y','Z']" :key="axis" :label="axis" :model-value="size[i]"
              :min="1" :max="64" :step="1" :precision="0" @update:model-value="size[i]=$event"/></span>
          </label>
          <p>{{ t('native.structureHint') }}</p>
        </template>
        <div v-if="link && local">{{ linkLabel }}
          <code v-if="biomeTag" data-decoration-tag>{{ t('native.biomeLabels') }} / {{ biomeTag }}</code>
          <ResourceInput data-native-binding v-model="binding" :label="linkLabel" :placeholder="required?t('native.externalBinding'):t('native.optional')"
            no-sub-inspector :provider="local.provider"/>
        </div>
        <div v-if="processors">{{ t('kind.processorList') }}
          <ResourceInput data-native-processor v-model="processor" :label="t('kind.processorList')" no-sub-inspector
            :provider="processors.provider" :placeholder="needsProcessor(project.version)?t('native.externalBinding'):t('native.optional')"/>
        </div>
        <div class="destination">
          <span>{{ info.pack.toUpperCase() }} / {{ project.version }}</span>
          <small v-if="rule" data-rule-preset>{{ rule.conditions.placement_pass }} / {{ 'Y = ' + (typeof rule.distribution.y==='object'?rule.distribution.y.extent.join(' … '):rule.distribution.y) }}</small>
          <code data-native-dest>{{ dest||info.directory+'/' }}</code>
        </div>
        <p v-if="info.source!=='jsonUI' && kind!=='uiTexture' && gate.allowed && gate.reason">{{ display(gate.reason) }}</p>
        <p v-if="problem" role="alert">{{ problem }}</p>
      </template>
      <label v-if="!existing && (!importing || file) && original?.resource!=='appearance'">{{ t('library.editorName') }}
        <LInput data-native-name v-model="displayName" :label="t('library.editorName')" :maxlength="80" :placeholder="t('library.editorHint')"/>
      </label>
      <p v-if="error" role="alert">{{ display(error) }}</p>
      <div class="l-dialog-actions">
        <LButton :disabled="busy" @click="visible=false">{{ t('common.cancel') }}</LButton>
        <LButton v-if="existing" data-native-open variant="primary" :disabled="busy" @click="submit(true)">{{ t('native.openExisting') }}</LButton>
        <LButton v-else type="submit" data-native-submit variant="primary" :disabled="!canSubmit">{{ t(busy?'studio.busy':importing?'common.import':'common.create') }}</LButton>
      </div>
    </form>
  </LDialog>
</template>
<style scoped>
.native-create{width:var(--l-dialog-md)}
form,label:not(.l-switch,.l-check){display:grid;min-width:0;gap:6px;overflow-wrap:anywhere}
form{padding:3px;max-height:calc(100dvh - 104px);overflow:auto;gap:13px}
form>:is(.l-switch,.l-check){justify-self:start}
.two,.three{display:grid;grid-template-columns:1fr 1.25fr;gap:10px;min-width:0}
.three{grid-template-columns:repeat(3,minmax(0,1fr))}
.destination{display:grid;gap:4px;padding:10px 12px;border-radius:6px;background:color-mix(in srgb,currentColor 5%,transparent)}
.destination span,p{color:var(--l-text-2);font-size:12px;line-height:1.6}
code{font:12px/1.55 var(--l-mono);user-select:text}
[role=alert]{color:var(--l-accent-amber)}
</style>
