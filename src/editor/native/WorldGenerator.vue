<script setup lang="ts">
import {computed,ref,watchEffect} from 'vue';
import {LButton,LNumber,LPropertyGroup,LPropertyRow,LSelect,LSwitch} from 'lattice-ui';
import {t,type Key} from '../../../electron/i18n';
import {defaultLayers,initialTerrain,presets,resolveTerrain,terrainTarget,type Mode,type Terrain,type Piece,type Deposit} from '../../../electron/worldgen/terrain';
import {createSampler} from '../../../electron/worldgen/sampler';
import {makeProvider} from '../resources/selection';
import ResourceField from '../resources/ResourceField.vue';
import {useNativePicker} from './resources';
import type {NativeEditor} from './editor';
import {generatorOptions} from './generatorOptions';

const props=defineProps<{editor:NativeEditor;scope:string;min:number;max:number}>();
const model=defineModel<Terrain>();
const e=props.editor;
const nativePicker=useNativePicker();
function terrainPicker(kind:'block'|'biome'){
  const {provider}=nativePicker(e.catalog,kind,e.path);
  return makeProvider(provider.rows,{accept:row=>terrainTarget(kind,row.id,props.scope),required:t('native.requiredRef')});
}
const blocks=computed(()=>terrainPicker('block'));
const biomes=computed(()=>terrainPicker('biome'));
const label=(key:string)=>t(('native.wg.'+key) as Extract<Key,`native.wg.${string}`>);
const options=(list:readonly string[])=>list.map(value=>({value,label:label(value)}));
const plan=computed(()=>model.value&&resolveTerrain(model.value));
type Settings=NonNullable<Terrain['java']>;
const java=computed(()=>model.value?.java??{});
function extension(patch:Terrain['java']){
  const next={...java.value,...patch};
  model.value!.java=next;
}
function select(mode:Mode|'void'){
  if(mode==='void'){model.value=undefined;return;}
  if(mode===model.value?.mode)return;
  if(!model.value||mode==='noise'||model.value.mode==='noise'){
    model.value=initialTerrain(mode,[props.min,props.max]);
    return;
  }
  const p=model.value;
  if(mode!=='islands')delete p.cutoff;
  if(p.mode==='flat' && mode!=='flat'){
    const base=plan.value!.base;
    const amplitude=Math.max(0,Math.min(24,base-props.min,props.max-1-base));
    if(amplitude<24)p.amplitude=amplitude;
  }
  if(mode==='flat'){
    delete p.scale;delete p.amplitude;delete p.octaves;delete p.spawnRadius;delete p.blend;
  }
  p.mode=mode;
}
const heights=computed(()=>{
  const rows=['seed','base'] as (keyof typeof limits)[];
  if(model.value?.mode!=='flat'){
    rows.push('amplitude','scale','octaves');
    if(model.value?.mode==='islands')rows.push('cutoff');
    rows.push('spawnRadius');
    if(plan.value?.spawnRadius)rows.push('blend');
  }
  return rows;
});
const limits={seed:[-2147483648,2147483647],base:[-512,511],scale:[4,4096],amplitude:[0,384],octaves:[1,6],cutoff:[0,1],spawnRadius:[0,1024],blend:[0,1024]};
const layers=computed(()=>model.value?.layers??defaultLayers());
const replacements=computed(()=> {
  const ids=new Set(layers.value.map(l=>l.block));
  return makeProvider([...ids].map(id=>blocks.value.exact(id)??{id,name:id,type:'block',kind:'block',origin:'project' as const}),
    {required:t('native.requiredRef')});
});
const remaining=computed(()=>props.max-props.min-layers.value.reduce((n,l)=>n+l.depth,0));
const headroom=computed(()=>props.max-1-(plan.value!.base+plan.value!.amplitude));
const nextThreshold=computed(()=>{
  const last=plan.value?.regions.at(-1)?.threshold??0;
  const next=Math.min(.999,Math.round((last+1)*500)/1000);
  return next>last?next:undefined;
});
function limit(k:keyof typeof limits){
  if(k==='base')return [props.min,props.max-1];
  if(k==='amplitude')return [0,Math.max(0,Math.min(384,plan.value!.base-props.min,props.max-1-plan.value!.base))];
  return limits[k];
}
function updateHeight(k:keyof typeof limits,value:number){
  model.value![k]=value;
  if(k==='spawnRadius'&&!value)delete model.value!.blend;
}
function setLayer(index:number,patch:Partial<{block:string;depth:number}>){
  model.value!.layers=layers.value.map((l,i)=>i===index?{...l,...patch}:l);
}
function remove(key:'layers'|'regions'|'ores'|'features',index:number){
  const p=model.value!;
  if(key==='layers'&&!p.layers)p.layers=layers.value;
  p[key]!.splice(index,1);
  if(!p[key]!.length){
    delete p[key];
    if(key==='regions')delete p.biomeScale;
  }
}
function sea(active:boolean){
  const p=model.value!;
  if(active)p.seaLevel=plan.value!.base;
  else {delete p.seaLevel;delete p.fluid;}
}
const clampY=(y:number)=>Math.max(props.min,Math.min(props.max-1,y));
function oreBounds(k:'minY'|'maxY'|'scale'|'threshold',ore:Deposit){
  switch(k){
    case 'minY':return [props.min,clampY(ore.maxY)];
    case 'maxY':return [clampY(ore.minY),props.max-1];
    case 'scale':return [2,1024];
    case 'threshold':return [0,1];
  }
}
const piece=():Piece=>({x:0,y:1,z:0,width:1,height:Math.min(4,headroom.value),length:1,block:'minecraft:oak_log'});
const dimensions=['x','y','z','width','height','length'] as const;
function partBounds(k:typeof dimensions[number],p:Piece,spacing:number) {
  const half=Math.floor(spacing/2),end=spacing-half;
  switch(k){
    case 'x':case 'z':return [-half,Math.max(-half,end-(k==='x'?p.width:p.length))];
    case 'y':return [1,Math.max(1,Math.min(96,headroom.value-p.height+1))];
    case 'width':case 'length':return [1,Math.max(1,Math.min(64,end-(k==='width'?p.x:p.z)))];
    case 'height':return [1,Math.max(1,Math.min(96,headroom.value-p.y+1))];
  }
}
const environment=['skylight','natural','ultrawarm','ceiling'] as const;
const preset=computed(()=>java.value.preset??'overworld');
const nether=computed(()=>preset.value==='nether');
const end=computed(()=>preset.value==='end');
const defaults=computed(()=>({skylight:!nether.value,natural:!nether.value&&!end.value,ultrawarm:nether.value,ceiling:nether.value}));
const canvas=ref<HTMLCanvasElement>();
watchEffect(()=>{
  const node=canvas.value,p=plan.value;
  if(!node||!p||p.mode==='noise')return;
  const sample=createSampler(p,props.min);
  const ctx=node.getContext('2d')!;
  for(let row=0;row<node.height;row++)for(let col=0;col<node.width;col++){
    const x=(col-node.width/2)*2,z=(row-node.height/2)*2,h=sample.height(x,z);
    const light=48+24*(h-p.base)/(p.amplitude||1)+Math.max(-12,Math.min(12,(h-sample.height(x-2,z-2))*3));
    ctx.fillStyle=p.seaLevel!==undefined&&h<p.seaLevel?(p.fluid==='minecraft:lava'?'#d36129':'#417da8'):h<props.min?'#17232d':
      'hsl('+(158-sample.region(x,z)*33)+' 39% '+light+'%)';
    ctx.fillRect(col,row,1,1);
  }
  ctx.fillStyle='#fff';ctx.fillRect(node.width/2,node.height/2,1,1);
},{flush:'post'});
</script>

<template>
  <section class="terrain" data-worldgen>
    <LPropertyRow :label="label('generator')">
      <LSelect :model-value="model?.mode??'void'" :options="generatorOptions(scope)" :label="label('generator')"
        :disabled="e.locked" @update:model-value="select($event as Mode|'void')"/>
    </LPropertyRow>
    <template v-if="model&&plan">
      <template v-if="model.mode!=='noise'">
        <canvas v-if="model.mode!=='flat'||plan.regions.length" ref="canvas" width="168" height="54" :aria-label="label('preview')"/>
        <div class="grid">
          <label v-for="k in heights" :key="k">{{ label(k) }}
            <LNumber :label="label(k)" :model-value="plan[k]" :min="limit(k)[0]" :max="limit(k)[1]" :data-terrain-field="k" :disabled="e.locked"
              :precision="k==='cutoff'?3:0" :step="k==='cutoff'?0.01:1" @update:model-value="updateHeight(k,$event)"/>
          </label>
        </div>
        <LPropertyGroup :label="label('layers')">
          <div class="layer headings" aria-hidden="true"><span>{{ label('block') }}</span><span>{{ label('depth') }}</span></div>
          <div v-for="(layer,i) in layers" :key="i" class="layer">
            <ResourceField :provider="blocks" :model-value="layer.block" :disabled="e.locked" :label="label('block')" @update:model-value="setLayer(i,{block:$event??''})"/>
            <LNumber :label="label('depth')" :title="label('depth')" :model-value="layer.depth" :min="1" :max="Math.max(1,layer.depth+remaining)" :step="1" :precision="0"
              :disabled="e.locked" @update:model-value="setLayer(i,{depth:$event})"/>
            <LButton icon="trash" variant="subtle" icon-only :label="t('common.remove')" :disabled="e.locked||layers.length===1" @click="remove('layers',i)"/>
          </div>
          <LButton icon="plus" variant="subtle" :disabled="e.locked||layers.length>=12||remaining<1" @click="model.layers=[...layers,{block:'minecraft:stone',depth:1}]">{{ t('common.add') }}</LButton>
          <LPropertyRow :label="label('seaLevel')">
            <LSwitch :label="label('seaLevel')" hide-label :model-value="model.seaLevel!==undefined" :disabled="e.locked" @update:model-value="sea"/>
          </LPropertyRow>
          <div v-if="model.seaLevel!==undefined" class="grid">
            <LNumber v-model="model.seaLevel" :label="label('seaLevel')" :min="min" :max="max-1" :precision="0" :step="1" :disabled="e.locked"/>
            <LSelect :label="label('fluid')" :model-value="plan.fluid" :disabled="e.locked" :options="['water','lava'].map(k=>({value:'minecraft:'+k,label:label(k)}))" @update:model-value="model.fluid=$event"/>
          </div>
        </LPropertyGroup>
        <LPropertyGroup :label="label('regions')" :collapsed="true">
          <LPropertyRow v-if="model.regions" :label="label('biomeScale')">
            <LNumber :model-value="plan.biomeScale" :min="8" :max="4096" :precision="0" :step="1" :label="label('biomeScale')" :disabled="e.locked" @update:model-value="model.biomeScale=$event"/>
          </LPropertyRow>
          <div v-for="(band,i) in model.regions" :key="i" class="entry">
            <div class="bar">
              <ResourceField v-model="band.biome" :provider="biomes" :label="t('kind.biome')" :disabled="e.locked"/>
              <LButton icon="trash" variant="subtle" icon-only :label="t('common.remove')" :disabled="e.locked" @click="remove('regions',i)"/>
            </div>
            <LPropertyRow :label="label('surface')">
              <ResourceField v-model="band.surface" :provider="blocks" :label="label('surface')" :disabled="e.locked"/>
            </LPropertyRow>
            <LPropertyRow :label="label('threshold')">
              <LNumber v-model="band.threshold" :min="(plan.regions[i-1]?.threshold??0)+0.001" :max="(plan.regions[i+1]?.threshold??1)-0.001"
                :precision="3" :step="0.01" :label="label('threshold')" :disabled="e.locked"/>
            </LPropertyRow>
          </div>
          <LButton icon="plus" variant="subtle" :disabled="e.locked||plan.regions.length>=7||nextThreshold===undefined"
            @click="model.regions=[...plan.regions,{threshold:nextThreshold!,biome:'minecraft:desert',surface:'minecraft:sand'}]">{{ t('common.add') }}</LButton>
        </LPropertyGroup>
        <LPropertyGroup :label="label('ores')" :collapsed="true">
          <LPropertyRow :label="label('caves')">
            <LSwitch :model-value="!!model.caves" hide-label :label="label('caves')" :disabled="e.locked"
              @update:model-value="$event?model.caves={scale:21,threshold:0.68}:delete model.caves"/>
          </LPropertyRow>
          <div v-if="model.caves" class="grid">
            <label>{{ label('scale') }}<LNumber v-model="model.caves.scale" :min="2" :max="1024" :precision="0" :step="1" :label="label('scale')" :disabled="e.locked"/></label>
            <label>{{ label('threshold') }}<LNumber v-model="model.caves.threshold" :min="0" :max="1" :precision="3" :step="0.01" :label="label('threshold')" :disabled="e.locked"/></label>
          </div>
          <div v-for="(ore,i) in model.ores" :key="i" class="entry">
            <div class="bar">
              <ResourceField v-model="ore.block" :provider="blocks" :label="label('ore')" :disabled="e.locked"/>
              <LButton icon="trash" variant="subtle" icon-only :label="t('common.remove')" :disabled="e.locked" @click="remove('ores',i)"/>
            </div>
            <LPropertyRow :label="label('replace')">
              <ResourceField :model-value="ore.replace" :provider="replacements" :label="label('replace')" :disabled="e.locked"
                @update:model-value="ore.replace=$event??ore.replace"/>
            </LPropertyRow>
            <div class="grid">
              <label v-for="k in (['minY','maxY','scale','threshold'] as const)" :key="k">{{ label(k) }}
                <LNumber v-model="ore[k]" :min="oreBounds(k,ore)[0]" :max="oreBounds(k,ore)[1]"
                  :step="k==='threshold'?0.01:1" :precision="k==='threshold'?3:0" :label="label(k)" :disabled="e.locked"/>
              </label>
            </div>
          </div>
          <LButton icon="plus" variant="subtle" :disabled="e.locked||plan.ores.length>=8"
            @click="model.ores=[...plan.ores,{block:'minecraft:iron_ore',replace:layers.at(-1)!.block,minY:min,maxY:clampY(plan.base),scale:5,threshold:0.83}]">{{ label('ore') }}</LButton>
        </LPropertyGroup>
        <LPropertyGroup :label="label('features')" :collapsed="true">
          <div v-for="(feature,i) in model.features" :key="i" class="entry">
            <div class="bar">
              <div class="grid">
                <label>{{ label('spacing') }}<LNumber v-model="feature.spacing" :min="3" :max="128" :precision="0" :step="1" :label="label('spacing')" :disabled="e.locked"/></label>
                <label>{{ label('chance') }}<LNumber v-model="feature.chance" :min="0" :max="1" :precision="3" :step="0.01" :label="label('chance')" :disabled="e.locked"/></label>
              </div>
              <LButton icon="trash" variant="subtle" icon-only :label="t('common.remove')" :disabled="e.locked" @click="remove('features',i)"/>
            </div>
            <div v-for="(part,j) in feature.parts" :key="j" class="entry">
              <div class="bar">
                <ResourceField v-model="part.block" :provider="blocks" :label="label('block')" :disabled="e.locked"/>
                <LButton icon="trash" variant="subtle" icon-only :label="t('common.remove')" :disabled="e.locked||feature.parts.length===1" @click="feature.parts.splice(j,1)"/>
              </div>
              <div class="grid xyz">
                <label v-for="k in dimensions" :key="k">{{ k.length===1?k.toUpperCase():label(k) }}
                  <LNumber v-model="part[k]" :min="partBounds(k,part,feature.spacing)[0]" :max="partBounds(k,part,feature.spacing)[1]"
                    :precision="0" :step="1" :label="k.length===1?k.toUpperCase():label(k)" :disabled="e.locked"/>
                </label>
              </div>
            </div>
            <LButton icon="plus" variant="subtle" :disabled="e.locked||headroom<1||feature.parts.length>=24" @click="feature.parts.push(piece())">{{ label('parts') }}</LButton>
          </div>
          <LButton icon="plus" variant="subtle" :disabled="e.locked||headroom<1||plan.features.length>=8"
            @click="model.features=[...plan.features,{spacing:12,chance:0.5,parts:[piece()]}]">{{ label('features') }}</LButton>
        </LPropertyGroup>
      </template>
      <template v-else>
        <LPropertyRow :label="label('preset')">
          <LSelect :model-value="preset" :options="options(presets)" :label="label('preset')" :disabled="e.locked" @update:model-value="extension({preset:$event as Settings['preset']})"/>
        </LPropertyRow>
        <LPropertyRow :label="label('biomeSource')">
          <LSelect :model-value="java.biomeSource??(nether?'nether':end?'end':'overworld')" :options="options(['overworld','nether','end','fixed'])" :label="label('biomeSource')" :disabled="e.locked" @update:model-value="extension({biomeSource:$event as Settings['biomeSource']})"/>
        </LPropertyRow>
      </template>
      <LPropertyGroup v-if="scope!=='bedrock'" label="Java" :collapsed="true">
        <template v-if="model.mode!=='noise'">
          <LPropertyRow v-for="k in (['structures','decoration'] as const)" :key="k" :label="label(k)">
            <LSwitch :model-value="java[k]??false" hide-label :label="label(k)" :disabled="e.locked" @update:model-value="extension({[k]:$event})"/>
          </LPropertyRow>
        </template>
        <LPropertyRow v-for="k in environment" :key="k" :label="label(k)">
          <LSwitch :model-value="java[k]??defaults[k]" hide-label :label="label(k)" :disabled="e.locked" @update:model-value="extension({[k]:$event})"/>
        </LPropertyRow>
        <LPropertyRow :label="label('effects')">
          <LSelect :model-value="java.effects??(end?'the_end':nether?'the_nether':'overworld')" :options="options(['overworld','the_nether','the_end'])" :label="label('effects')" :disabled="e.locked" @update:model-value="extension({effects:$event as Settings['effects']})"/>
        </LPropertyRow>
        <LPropertyRow :label="label('ambientLight')">
          <LNumber :model-value="java.ambientLight??(nether?0.1:0)" :min="0" :max="1" :step="0.01" :precision="3" :label="label('ambientLight')" :disabled="e.locked" @update:model-value="extension({ambientLight:$event})"/>
        </LPropertyRow>
        <LPropertyRow :label="label('coordinateScale')">
          <LNumber :model-value="java.coordinateScale??(nether?8:1)" :min="0.00001" :max="30000000" :step="1" :precision="5" :label="label('coordinateScale')" :disabled="e.locked" @update:model-value="extension({coordinateScale:$event})"/>
        </LPropertyRow>
        <LPropertyRow :label="label('fixedTime')">
          <div class="bar">
            <LNumber v-if="java.fixedTime!==undefined" :model-value="java.fixedTime" :min="0" :max="23999" :step="100" :precision="0" :label="label('fixedTime')" :disabled="e.locked" @update:model-value="extension({fixedTime:$event})"/>
            <LSwitch :model-value="java.fixedTime!==undefined" hide-label :label="label('fixedTime')" :disabled="e.locked" @update:model-value="$event?extension({fixedTime:6000}):delete java.fixedTime"/>
          </div>
        </LPropertyRow>
      </LPropertyGroup>
    </template>
  </section>
</template>

<style scoped>
.terrain,.entry,.grid,label,.bar,.layer{display:grid;min-width:0;gap:7px;grid-template-columns:minmax(0,1fr)}
.terrain{padding-top:10px;border-top:1px solid var(--l-line);container-type:inline-size}
.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 10px}
.terrain :deep(.l-number){width:100%;max-width:none;min-width:0}
.terrain :deep(.l-number button){width:22px}
.terrain :deep(.l-number input){min-width:0;padding-inline:3px;text-align:center}
.headings{font-size:11px;color:var(--l-text-2)}
.headings span:last-child{text-align:center}
.xyz{grid-template-columns:repeat(3,minmax(0,1fr))}
.bar,.layer{grid-template-columns:minmax(0,1fr) auto;align-items:center}
.layer{grid-template-columns:minmax(0,1fr) 92px calc(var(--l-control-h) + 4px);gap:4px}
.entry{padding-block:8px;border-top:1px solid var(--l-line)}
label{color:var(--l-text-2);gap:4px}
canvas{width:100%;max-height:116px;image-rendering:pixelated;border-radius:5px}
@container (width<350px){.xyz{grid-template-columns:repeat(2,minmax(0,1fr))}}
@container (width<290px){
  .layer{grid-template-columns:minmax(0,1fr) calc(var(--l-control-h) + 4px)}
  .layer>:first-child{grid-column:1/-1}
  .headings{display:none}
  .layer:not(.headings){padding-bottom:6px;border-bottom:1px solid var(--l-line)}
}
@container (width<250px){.grid{grid-template-columns:minmax(0,1fr)}}
</style>
