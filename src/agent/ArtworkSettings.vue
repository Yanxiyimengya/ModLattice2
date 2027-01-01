<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref,watch} from 'vue';
import {LButton,LInput,LPropertyGroup,LSelect,LSwitch} from 'lattice-ui';
import {locale,t} from '../../electron/i18n';
import type {ArtView,Request} from '../../electron/agent/protocol';
const props=defineProps<{session:string}>();
const zh=computed(()=>locale()==='zh-CN');
const view=ref<ArtView>(),folder=ref(''),target=ref(''),busy=ref(false),issue=ref('');
const virtualFolder=ref('');
const selection=computed(()=>view.value?.selection);
const folders=computed(()=>(view.value?.folders??[]).map(value=>({value,label:value})));
const follows=computed(()=>view.value?.following??[]);
const tracks=computed(()=>[...new Set([...follows.value,...(selection.value?.action==='sync'&&!selection.value.files&&!target.value?[selection.value.asset]:[])])]);
const targets=computed(()=>[{value:'',label:zh.value?'仅导入':'Import only'},...(view.value?.targets??[]).map(row=>({value:row.id,label:row.name}))]);
const message=computed(()=>{
  const reason=issue.value;
  if(!reason)return '';
  if(!zh.value)return reason.replaceAll('_',' ');
  const messages:Record<string,string>={
    conflict:'预览后素材或工程已更新。请点右上角刷新，重新查看覆盖列表。',
    delivery_changed:'交付目录正在更新。请等导出完成后刷新。',
    target_changed:'绑定目标已更新。请刷新并重新选择目标。',
    local_change_or_collision:'读取期间工程文件发生变化。请等保存完成后刷新。',
    client_collision:'客户端实体文件已存在或已更新，请检查绑定目标。',
    animation_alias_collision:'动画别名已被占用，请检查目标实体的动画绑定。',
    atlas_collision:'图集中的名称已指向其他贴图，请检查图集。',
    duplicate_identifier:'其他资源使用了相同的模型或动画标识符，请修改交付文件中的标识符。',
    duplicate_texture:'目录中有多张主贴图，请只保留一张主贴图。',
    invalid_manifest:'交付清单与目录不符，请检查 delivery.json。',
    invalid_png:'贴图无法读取，请重新导出 PNG。',
    invalid_geometry:'请检查模型中的几何定义和标识符。',
    no_supported_assets:'目录中没有可导入的 PNG、模型或动画。',
    checksum_mismatch:'文件与 delivery.json 的校验值不一致，请重新导出。',
    missing_previous_slot:'交付缺少此前导入的文件类型，请导出完整素材。',
  };
  if(messages[reason])return messages[reason];
  if(/unsaved|pending|concurrent/.test(reason))return '请先完成当前编辑';
  if(/scope/.test(reason))return '目标平台不匹配';
  if(/square/.test(reason))return '需要正方形贴图';
  if(/model_required/.test(reason))return '缺少模型';
  if(/texture_only/.test(reason))return '请选择生物';
  if(/checksum/.test(reason))return '文件校验失败';
  if(/bone/.test(reason))return '骨骼不匹配';
  return '无法处理这份素材（'+reason+'）';
});
let timer:number|undefined,destinationTimer:number|undefined,sequence=0;
function changeDestination(value:string){
  virtualFolder.value=value;
  sequence++;
  busy.value=true;
  clearTimeout(destinationTimer);
  destinationTimer=window.setTimeout(()=>void update('inspect'),240);
}
type Action=Extract<Request,{type:'artwork'}>['action'];
async function update(action:Action='list',background=false,asset?:string){
  if(busy.value&&background)return;
  const seq=++sequence;
  if(!background)busy.value=true;
  try{
    const reply=await window.desktop.agent({type:'artwork',session:props.session,action,
      ...(virtualFolder.value?{virtualFolder:virtualFolder.value}:{}),...(asset?{asset}:{}),...(folder.value?{folder:folder.value}:{}),...(target.value?{target:target.value}:{}),
      ...(action==='apply'||action==='follow'?{review:selection.value?.review}:{})});
    if(sequence!==seq)return;
    const next=reply.artwork;
    if(!next){if(!background){issue.value=reply.error??'';if(view.value)view.value.selection=undefined;}return;}
    const state=(v?:ArtView)=>[v?.folders,v?.targets,v?.following,v?.paused];
    if(background&&JSON.stringify(state(next))===JSON.stringify(state(view.value)))return;
    if(background&&!target.value){
      const added=next.folders.find(name=>!view.value?.folders.includes(name)&&follows.value.some(a=>name.startsWith(a+'-v')));
      if(added){folder.value=added;virtualFolder.value='';}
    }
    issue.value=next.issue??'';
    view.value=next;
    if(action==='inspect'||next.issue)return;
    if(!next.folders.includes(folder.value)){folder.value=next.folders[0]??'';virtualFolder.value='';}
    if(!next.targets.some(v=>v.id===target.value))target.value='';
    if(folder.value)await update('inspect');
  }catch{if(sequence===seq)issue.value='invalid_resource';}
  finally{if(sequence===seq)busy.value=false;}
}
watch(()=>props.session,()=>{clearTimeout(destinationTimer);virtualFolder.value=folder.value=target.value='';view.value=undefined;void update();});
onMounted(()=>{void update();timer=window.setInterval(()=>{if(!document.hidden)void update('list',true);},3500);});
onBeforeUnmount(()=>{sequence++;clearTimeout(destinationTimer);clearInterval(timer);});
</script>

<template>
  <LPropertyGroup data-artwork :label="t('agent.artwork')">
    <div class="art">
      <div class="bar">
        <LButton icon="folder" variant="subtle" :disabled="busy" @click="update('open')">{{ t('project.openFolder') }}</LButton>
        <LSelect v-if="folders.length" data-art-folder class="grow" :label="zh?'交付目录':'Delivery'" :model-value="folder" :options="folders"
          :disabled="busy" @update:model-value="v=>{folder=v;virtualFolder=target='';update('inspect')}"/>
        <span v-else class="grow">{{ zh?'暂无交付':'No deliveries' }}</span>
        <LButton icon="reset" data-art-refresh icon-only variant="subtle" :label="t('commands.refresh')" :title="t('commands.refresh')" :disabled="busy" @click="update()"/>
      </div>
      <div v-if="folder" class="bar destination">
        <span>{{ zh?'资源库目录':'Resource folder' }}</span>
        <LInput class="grow" data-art-destination :model-value="virtualFolder" :maxlength="256"
          :label="zh?'资源库目录':'Resource folder'"
          :placeholder="zh?'例如 特效/火焰。留空保留原位置，. 表示根目录':'Effects/Fire. Blank keeps location, . selects root'"
          @update:model-value="changeDestination"/>
      </div>
      <div v-if="folder" class="bar detail">
        <img v-if="selection?.image" :src="selection.image" :alt="selection.asset"/>
        <LSelect v-if="targets.length>1" data-art-target class="grow" :label="zh?'绑定资源':'Bind resource'" :model-value="target"
          :options="targets" :disabled="busy" @update:model-value="v=>{target=v;update('inspect')}"/>
        <span v-else class="grow">{{ selection?.asset }}</span>
        <LButton v-if="selection" data-art-apply :icon="target?'link':'save'" :variant="selection.files?'primary':'subtle'"
          :disabled="busy||!selection.files" @click="update('apply')">{{
            !selection.files?(zh?'已同步':'Current'):target?(zh?'绑定':'Bind'):selection.overwrites?.length?(zh?'覆盖':'Overwrite'):selection.action==='sync'?(zh?'更新':'Update'):(zh?'导入':'Import')
          }}</LButton>
      </div>
      <div v-if="selection?.overwrites?.length" class="overwrite" role="status">
        {{ zh?'将覆盖以下素材（包括已保存的本地修改）':'These files will be overwritten, including saved local edits' }}
        <div v-for="path in selection.overwrites" :key="path">{{ path }}</div>
      </div>
      <div v-for="name in tracks" :key="name" class="bar tracking">
        <LSwitch data-art-follow :model-value="follows.includes(name)" :disabled="busy" :label="zh?'本次自动更新':'Auto-update this session'"
          @update:model-value="v=>update(v?'follow':'unfollow',false,name)"/>
        <span class="grow" :title="name">{{ name }}</span>
        <span v-if="view?.paused?.includes(name)" role="alert">{{ zh?'已暂停':'Paused' }}</span>
      </div>
      <div v-if="issue" role="alert" :title="issue">{{ message }}</div>
    </div>
  </LPropertyGroup>
</template>

<style scoped>
.art{padding:8px 10px;container-type:inline-size}
.bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0}
.tracking,.destination{padding-top:8px;font-size:12px}
.tracking span{text-align:right}
.detail{padding-top:8px;margin-top:8px;border-top:1px solid var(--l-line)}
.grow{min-width:0;flex:1 1 110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
span{color:var(--l-text-2)}
img{height:42px;width:42px;object-fit:contain;image-rendering:pixelated;border-radius:5px;border:1px solid var(--l-line)}
.overwrite{margin-top:8px;font-size:12px;overflow-wrap:anywhere;color:var(--l-text-2)}
[role=alert]{margin-top:6px;color:var(--l-danger);overflow-wrap:anywhere}
@container(max-width:280px){.grow{order:2;flex-basis:100%}.bar{justify-content:space-between}}
</style>
