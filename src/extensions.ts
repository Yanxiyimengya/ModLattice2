import {computed,shallowRef} from 'vue';
import {t,type Text} from '../electron/i18n';
import type {PluginInfo,PluginUpdate} from '../electron/application/extensions';
import {errorMessage} from './start/projects';

export const plugins=shallowRef<PluginInfo[]>([]);
export const pluginError=shallowRef<Text>();
export const pluginBusy=shallowRef(false);
export async function updatePlugins(request:PluginUpdate={type:'list'}){
  if(pluginBusy.value)return;
  pluginBusy.value=true;
  pluginError.value=undefined;
  try{plugins.value=await window.desktop.plugins(request);}
  catch(error){pluginError.value=errorMessage(error);}
  finally{pluginBusy.value=false;}
}
export function pluginTitle(command:{id:string;title:string}){
  return command.id==='ext:demo.stack/limit'?t('plugins.limit'):command.title;
}
export const itemCommands=computed(()=>plugins.value.flatMap(row=>
  row.enabled&&!row.blocked?row.commands.map(command=>({
    id:command.id,label:pluginTitle(command),icon:'command' as const,
  })):[]));
