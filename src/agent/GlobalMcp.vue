<script setup lang="ts">
import {onMounted,ref} from 'vue';
import {LButton,LPropertyGroup,LSwitch} from 'lattice-ui';
import profiles from '../../electron/composition/mcpClients.json';
import {t} from '../../electron/i18n';
import type {Request} from '../../electron/agent/protocol';

type Action=Extract<Request,{type:'integration'}>['action'];
const busy=ref(false),headless=ref(false),message=ref('');
const states=ref<Record<string,string>>({});
const installed=(id:string)=>['installed','headless'].includes(states.value[id]);
async function run(action:Action,client?:string){
  if(action!=='status'){busy.value=true;message.value='';}
  try{
    const {text}=await window.desktop.agent({type:'integration',action,client,headless:headless.value});
    if(!text||text==='failed')throw Error();
    if(action==='config'||action==='command'){
      await navigator.clipboard.writeText(text);
      message.value=t('agent.gatewayCopied');
    }else if(client){
      states.value[client]=text;
      if(action==='status'&&text==='headless')headless.value=true;
      if(action==='install')message.value=installed(client)?t('agent.gatewayReady'):
        t(text==='nodeMissing'?'agent.gatewayNode':text==='missing'?'agent.gatewayMissing':'agent.gatewayFailed');
    }
  }catch{if(action!=='status')message.value=t('agent.gatewayFailed');}
  finally{if(action!=='status')busy.value=false;}
}
onMounted(()=>{for(const p of profiles)void run('status',p.id);});
</script>
<template>
  <LPropertyGroup :label="t('agent.gateway')">
    <div class="gateway" data-global-mcp>
      <p>{{t('agent.gatewayHint')}}</p>
      <LSwitch v-model="headless" :label="t('agent.gatewayHeadless')" data-global-headless/>
      <div class="line">
        <LButton :disabled="busy" data-global-json @click="run('config')">{{t('agent.gatewayCopy')}}</LButton>
        <LButton :disabled="busy" data-global-command @click="run('command')">{{t('agent.gatewayCommand')}}</LButton>
      </div>
      <div class="line" v-for="profile in profiles" :key="profile.id">
        <strong>{{profile.label}}</strong>
        <span v-if="installed(profile.id)">{{t('agent.gatewayInstalled')}}</span>
        <LButton variant="primary" :data-install-client="profile.id" :disabled="busy" @click="run('install',profile.id)">
          {{ t(installed(profile.id)||states[profile.id]==='other'?'agent.gatewayUpdate':'agent.gatewayInstall') }}
        </LButton>
        <LButton v-if="installed(profile.id)" :data-remove-client="profile.id" :disabled="busy" @click="run('remove',profile.id)">
          {{t('agent.gatewayRemove')}}
        </LButton>
      </div>
      <p role="status" v-if="message">{{message}}</p>
    </div>
  </LPropertyGroup>
</template>
<style scoped>
.gateway{display:grid;gap:9px;padding:8px 10px;min-width:0}
.line{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
strong{margin-right:auto}
p,span{margin:0;font-size:12px;line-height:1.55;color:var(--l-text-2);overflow-wrap:anywhere}
</style>
