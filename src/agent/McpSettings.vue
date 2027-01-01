<script setup lang="ts">
import {computed,onMounted,ref,watch} from 'vue';
import {LButton,LIcon,LInput,LPropertyGroup,LSegmentedControl,LSwitch} from 'lattice-ui';
import type {ServerDraft,ServerView,McpRequest,Transport} from '../../electron/agent/mcp/config';
import {t,type SimpleKey} from '../../electron/i18n';
import {label} from './labels';

const props=defineProps<{updates?:ServerView[]}>();
const servers=ref<ServerView[]>([]);
watch(()=>props.updates,v=>{if(v)servers.value=v;});
const busy=ref(false),error=ref(''),editing=ref<string>(),remove=ref(''),expanded=ref(''),query=ref('');
const importing=ref(false),json=ref('');
const inspecting=ref('');
const name=ref(''),command=ref(''),cwd=ref(''),url=ref(''),args=ref<string[]>([]),transport=ref<Transport>('stdio');
const pairs=ref<{key:string;value:string;saved?:string}[]>([]);
const local=computed(()=>transport.value==='stdio');
const types=computed(()=>[
  {value:'stdio',label:t('agent.mcpLocal'),icon:'command'},
  {value:'http',label:'HTTP',icon:'link'},
  {value:'sse',label:'SSE',icon:'layers'},
] as const);
const status={offline:'agent.mcpOffline',connected:'agent.mcpOnline',connecting:'agent.mcpConnecting',error:'agent.mcpFailed'} as const;
const errors:Record<string,SimpleKey>={provider_auth:'agent.mcpAuth',provider_network:'agent.mcpNetwork',bad_args:'agent.mcpInvalid',
  not_found:'agent.mcpMissing',conflict:'agent.mcpConflict',denied:'agent.mcpSecret',not_ready:'agent.mcpStore',incomplete:'agent.mcpFailed'};
const explain=(code:string)=>errors[code]?t(errors[code]):label(code);
const shown=(s:ServerView)=>s.tools.filter(k=>[k.name,k.description,k.alias].join(' ').toLowerCase().includes(query.value.trim().toLowerCase()));
async function request(req:McpRequest){
  const stop=req.action==='disconnect';
  if(busy.value&&!stop)return;
  if(!stop)busy.value=true;
  error.value='';
  try{
    const r=await window.desktop.agent(req);
    if(r.error){error.value=explain(r.error);return;}
    if(r.servers)servers.value=r.servers;
    return r;
  }catch{error.value=t('agent.mcpFailed');}
  finally{if(!stop)busy.value=false;}
}
onMounted(()=>request({type:'mcp',action:'list'}));
function reset(){
  editing.value=undefined;
  importing.value=false;
  inspecting.value=remove.value=expanded.value=query.value=error.value=json.value='';
  pairs.value=[];
  name.value=command.value=cwd.value=url.value='';
  args.value=[];
}
async function edit(id=''){
  reset();
  const d:ServerDraft|undefined=id?(await request({type:'mcp',action:'edit',id}))?.serverDraft:{name:'',transport:'stdio'};
  if(!d)return;
  editing.value=id;
  name.value=d.name;
  transport.value=d.transport;
  command.value=d.command??'';
  args.value=d.args??[];
  cwd.value=d.cwd??'';
  url.value=d.url??'';
  pairs.value=Object.keys(d.env??d.headers??{}).map(key=>({key,value:'',saved:key}));
}
async function save(){
  if(importing.value){
    if(await request({type:'mcp',action:'import',json:json.value}))reset();
    return;
  }
  const values=Object.fromEntries(pairs.value.map(p=>[p.key.trim(),p.saved===p.key&&!p.value?null:p.value]));
  if(Object.keys(values).length!==pairs.value.length){error.value=t('agent.mcpInvalid');return;}
  const draft:ServerDraft={name:name.value,transport:transport.value,...(local.value?
    {command:command.value.trim(),cwd:cwd.value.trim(),args:[...args.value],env:values}:
    {url:url.value.trim(),headers:values})};
  if(await request({type:'mcp',action:'save',...(editing.value?{id:editing.value}:{}),draft}))reset();
}
async function action(id:string,action:'connect'|'refresh'|'disconnect'|'remove'){
  const r=await request({type:'mcp',action,id});
  if(!r)return;
  remove.value=query.value='';
  expanded.value=action==='connect'||action==='refresh'?id:'';
}
</script>
<template>
  <LPropertyGroup :label="t('agent.mcpServers')">
    <div class="services" :class="{editing:editing!==undefined}" data-mcp>
      <div class="meta">{{ t('agent.mcpLaunch') }}</div>
      <template v-if="editing===undefined&&!importing">
        <div class="line">
          <LButton icon="plus" data-mcp-add :disabled="busy" @click="edit()">{{ t('agent.mcpAdd') }}</LButton>
          <LButton icon="file" data-mcp-import variant="subtle" :disabled="busy" @click="reset();importing=true">{{ t('agent.mcpImport') }}</LButton>
        </div>
        <section v-for="s in servers" :key="s.id" :data-mcp-server="s.name" :data-status="s.status">
          <div class="line">
            <LIcon :name="s.transport==='stdio'?'command':'link'"/>
            <div class="grow">
              <strong :title="s.name">{{ s.name }}</strong>
              <div class="meta"><i :class="s.status"/>{{ t(status[s.status]) }}<span>{{ s.transport==='stdio'?'stdio':s.transport.toUpperCase() }}</span></div>
            </div>
            <template v-if="s.status==='connected'">
              <LButton icon="list" data-mcp-tools variant="subtle" :title="t('agent.mcpTools')" :aria-expanded="expanded===s.id"
                @click="expanded=expanded===s.id?'':s.id;query=''">{{ s.tools.filter(k=>k.enabled).length }}/{{ s.tools.length }}</LButton>
              <LButton icon-only icon="reset" data-mcp-refresh variant="subtle" :label="t('agent.mcpRefresh')" :title="t('agent.mcpRefresh')" :disabled="busy" @click="action(s.id,'refresh')"/>
            </template>
            <LButton v-if="s.status==='connected'||s.status==='connecting'" data-mcp-stop icon-only icon="unlink" variant="subtle"
              :label="t('agent.unlink')" :title="t('agent.unlink')" @click="action(s.id,'disconnect')"/>
            <LButton v-else data-mcp-connect icon="link" :disabled="busy" @click="action(s.id,'connect')">{{ t('agent.link') }}</LButton>
            <LButton data-mcp-edit icon-only icon="settings" variant="subtle" :label="t('agent.editProvider')" :title="t('agent.editProvider')" :disabled="busy" @click="edit(s.id)"/>
            <LButton data-mcp-delete icon-only icon="trash" variant="subtle" :label="t('agent.delete')" :title="t('agent.delete')" :disabled="busy" @click="remove=s.id"/>
          </div>
          <div v-if="remove===s.id" class="line">
            <span class="grow">{{ t('agent.mcpDelete') }}</span>
            <LButton @click="remove=''">{{ t('common.cancel') }}</LButton>
            <LButton data-mcp-remove variant="danger" :disabled="busy" @click="action(s.id,'remove')">{{ t('agent.delete') }}</LButton>
          </div>
          <p v-else-if="s.error" role="alert">{{ explain(s.error) }}</p>
          <div v-else-if="expanded===s.id&&s.status==='connected'" class="tools">
            <LInput v-if="s.tools.length>6" v-model="query" type="search" icon="search" :label="t('agent.mcpSearch')" :placeholder="t('agent.mcpSearch')"/>
            <p v-if="!shown(s).length">{{ t('agent.mcpNoTools') }}</p>
            <div v-for="tool in shown(s)" :key="tool.name" :data-mcp-tool="tool.name">
              <div class="line">
                <LButton variant="subtle" icon-only :icon="inspecting===tool.alias?'chevronDown':'chevronRight'"
                  :label="t('agent.details')" :aria-expanded="inspecting===tool.alias"
                  @click="inspecting=inspecting===tool.alias?'':tool.alias"/>
                <code class="grow" :title="tool.description">{{ tool.name }}</code>
                <LSwitch :model-value="tool.enabled" hide-label :label="tool.name" :disabled="busy"
                  @update:model-value="enabled=>request({type:'mcp',action:'toggle',id:s.id,tool:tool.name,enabled})"/>
              </div>
              <div v-if="inspecting===tool.alias" class="detail">
                <p v-if="tool.description">{{ tool.description }}</p>
                <pre>/mcp {{ s.name }}/{{ tool.name }}</pre>
                <pre v-if="tool.parameters">{{ tool.parameters }}</pre>
              </div>
            </div>
          </div>
        </section>
      </template>
      <template v-else>
        <template v-if="importing">
          <span>{{ t('agent.mcpImport') }}</span>
          <LInput v-model="json" type="password" autofocus :label="t('agent.mcpImportHint')" :placeholder="t('agent.mcpImportHint')"/>
        </template>
        <template v-else>
          <span>{{ t('agent.mcpType') }}</span>
          <LSegmentedControl :model-value="transport" :options="types" :label="t('agent.mcpType')"
            @update:model-value="v=>{if(v!==transport){pairs=[];transport=v;}}"/>
          <span>{{ t('agent.mcpName') }}</span>
          <LInput v-model="name" autofocus data-mcp-name :label="t('agent.mcpName')"/>
          <template v-if="local">
            <span>{{ t('agent.mcpCommand') }}</span>
            <LInput v-model="command" data-mcp-command placeholder="node / npx / uvx" :label="t('agent.mcpCommand')"/>
            <div class="line key"><span>{{ t('agent.mcpArgs') }}</span>
              <LButton data-mcp-art icon="folder" variant="subtle" icon-only :label="t('agent.artwork')" :title="t('agent.artwork')" @click="args.push('{artwork.workspace}')"/>
              <LButton data-mcp-arg icon="plus" variant="subtle" icon-only :label="t('agent.mcpArg')" @click="args.push('')"/>
            </div>
            <div v-if="!args.length"/>
            <div v-for="(_,i) in args" :key="i" class="line additional">
              <LInput v-model="args[i]" class="grow" :label="t('agent.mcpArg')+' '+(i+1)" :placeholder="t('agent.mcpArg')"/>
              <LButton icon="minus" variant="subtle" icon-only :label="t('agent.delete')" @click="args.splice(i,1)"/>
            </div>
            <span>{{ t('agent.mcpCwd') }}</span>
            <LInput v-model="cwd" :label="t('agent.mcpCwd')"/>
          </template>
          <template v-else>
            <span>{{ t('agent.mcpURL') }}</span>
            <LInput v-model="url" data-mcp-url :label="t('agent.mcpURL')" :placeholder="transport==='http'?'https://…/mcp':'https://…/sse'"/>
          </template>
          <div class="line key"><span>{{ t(local?'agent.mcpEnv':'agent.mcpHeaders') }}</span>
            <LButton icon="plus" data-mcp-variable variant="subtle" icon-only :label="t(local?'agent.mcpEnv':'agent.mcpHeaders')"
              @click="pairs.push({key:!local&&!pairs.length?'Authorization':'',value:''})"/>
          </div>
          <div v-if="!pairs.length"/>
          <div v-for="(p,i) in pairs" :key="i" class="line additional">
            <LInput v-model="p.key" class="grow" :label="t('agent.mcpKey')" :placeholder="t('agent.mcpKey')"/>
            <LInput v-model="p.value" class="grow" type="password" :label="t('agent.mcpValue')"
              :placeholder="p.saved===p.key?'••••••••':p.key.toLowerCase()==='authorization'?'Bearer …':t('agent.mcpValue')"/>
            <LButton icon="minus" icon-only variant="subtle" :label="t('agent.delete')" @click="pairs.splice(i,1)"/>
          </div>
        </template>
        <div class="line foot">
          <LButton data-mcp-cancel :disabled="busy" @click="reset">{{ t('common.cancel') }}</LButton>
          <LButton icon="save" data-mcp-save variant="primary" :disabled="busy||(importing?!json:!name.trim()||!(local?command:url).trim())"
            @click="save">{{ t(importing?'agent.mcpImport':'agent.save') }}</LButton>
        </div>
      </template>
      <p v-if="error" role="alert">{{ error }}</p>
    </div>
  </LPropertyGroup>
</template>
<style scoped>
.services,.tools{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;min-width:0;padding:10px}
.services.editing{grid-template-columns:minmax(94px,23%) minmax(0,1fr);align-items:center}
.key{justify-content:space-between;color:var(--l-text-2)}
.additional{grid-column:2}
.foot,[role=alert]{grid-column:1/-1}
.services.editing>span{overflow-wrap:anywhere}
.services.editing>:deep([role=radiogroup]){justify-self:start;max-width:100%}
@media(max-width:800px){.services.editing{grid-template-columns:minmax(0,1fr)}.additional{grid-column:1}}
.services>span,.meta,.tools p{color:var(--l-text-2)}
.services>span{margin-top:3px}
.services :deep(input){min-width:0}
.line,.meta{display:flex;align-items:center;gap:6px;min-width:0}
.line{flex-wrap:wrap}
.grow{flex:1 1 92px;min-width:0}
strong,code{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.services>.meta{grid-column:1/-1;overflow-wrap:anywhere}
.meta{margin-top:4px;font-size:12px}
.meta span{margin-left:6px}
i{width:7px;height:7px;border-radius:50%;background:currentColor}
.connected{background:var(--l-accent-teal)}
.connecting,.error{background:var(--l-accent-amber)}
section,.foot,.tools{border-top:1px solid var(--l-line);padding-top:10px}
section>.line+.line,.tools{margin-top:10px}
.tools{max-height:300px;overflow:auto;padding:8px 0 0;align-content:start}
.tools:not(:has(> :nth-child(7))){overflow:visible;max-height:none}
.detail{padding:0 12px 2px 34px;user-select:text}
.detail pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0}
.foot{justify-content:flex-end;padding-bottom:6px}
p{margin:6px 0 0;overflow-wrap:anywhere}
[role=alert]{color:var(--l-danger)}
</style>
