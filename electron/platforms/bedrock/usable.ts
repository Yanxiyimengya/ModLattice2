import {createHash} from 'node:crypto';
import {posix} from 'node:path';
import {failure} from '../../i18n';
import {isObject} from '../../serialization/values';
import {patch,resourceJson,strictJson} from './bedrock';
import {usableKey,usableMinimum} from './componentContract';
import {versionNumber,release} from './compatibility/target';

export const usablePath='scripts/__ml_use.js';

export function projectUsable(components:unknown,format:unknown,version:string,path:string) {
  if(!isObject(components)||!Object.hasOwn(components,usableKey))return false;
  const config=components[usableKey];
  if(!isObject(config)||Object.keys(config).length||['food','shooter','throwable','projectile'].some(
    key=>Object.hasOwn(components,'minecraft:'+key)))throw failure('errors.file',{path,reason:usableKey});
  if(versionNumber(format)<versionNumber(usableMinimum)||versionNumber(version)<versionNumber(usableMinimum))
    throw failure('components.usableHelp');
  return true;
}

// Each exported pack owns its component registration. Native and custom callbacks
// can both fire for a single input. Coalesce only the declared items in this tick.
export function useRuntime(component:string,items:string[]) {
  return `import { world, system } from "@minecraft/server";
const ids=new Set(${JSON.stringify(items)});
const listeners=new Set();
const seen=new Set();
let tick=-1;
function dispatch(event) {
  const player=event.source;
  const stack=event.itemStack;
  if (!player || !stack) return;
  if (ids.has(stack.typeId)) {
    if (tick!==system.currentTick) { tick=system.currentTick; seen.clear(); }
    const key=player.id+"/"+stack.typeId;
    if (seen.has(key)) return;
    seen.add(key);
  }
  for (const listener of [...listeners]) {
    try { listener(event); }
    catch (error) { console.error("[ModLattice] itemUse "+String(error)); }
  }
}
function use(event) {
  if (event.itemStack && ids.has(event.itemStack.typeId))
    dispatch({source:event.source,itemStack:event.itemStack});
}
system.beforeEvents.startup.subscribe(event=>{
  event.itemComponentRegistry.registerCustomComponent(${JSON.stringify(component)},{onUse:use,onUseOn:use});
});
world.afterEvents.itemUse.subscribe(dispatch);
export const itemUse={
  subscribe(callback) { listeners.add(callback); return callback; },
  unsubscribe(callback) { listeners.delete(callback); }
};
`;
}

// Operate on the export copy only. Keep the stable ModLattice marker in source.
export function installUsable(items:Map<string,string>,files:Record<string,Uint8Array>,entry:string,version:string,manifest:string){
  const m=strictJson(manifest);
  const server=release(version)?.server;
  const dependencies=m.dependencies??=[];
  const pin=dependencies.find((d:{module_name?:string})=>d.module_name==='@minecraft/server');
  if(!server||!/^2\./.test(pin?pin.version:server))throw failure('components.usableHelp');
  if(!pin)dependencies.push({module_name:'@minecraft/server',version:server});
  if(Object.keys(files).some(path=>path.toLowerCase()===usablePath)||
    !entry.startsWith('scripts/')||!entry.endsWith('.js')||entry===usablePath||
    !files[entry]&&m.modules.some((mod:{type:string})=>mod.type==='script'))
    throw failure('errors.file',{path:entry,reason:usableKey});
  const component='ml_'+createHash('sha256').update(m.header.uuid).digest('hex').slice(0,16)+':use';
  const root=['minecraft:item','components'];
  for(const path of items.keys()){
    let text=Buffer.from(files[path]).toString('utf8');
    const fields=resourceJson(text)['minecraft:item'].components;
    if(Object.hasOwn(fields,component))throw failure('errors.file',{path,reason:component});
    text=patch(text,[...root,usableKey],undefined);
    text=patch(text,[...root,component],{});
    if(!Object.hasOwn(fields,'minecraft:interact_button'))text=patch(text,[...root,'minecraft:interact_button'],true);
    files[path]=Buffer.from(text);
  }
  const relative=posix.relative(posix.dirname(entry),usablePath);
  const link=relative.startsWith('.')?relative:'./'+relative;
  files[usablePath]=Buffer.from(useRuntime(component,[...items.values()].sort()));
  files[entry]=Buffer.from('import '+JSON.stringify(link)+';\n'+Buffer.from(files[entry]??[]).toString().replace(/^\uFEFF/,''));
  return JSON.stringify(m);
}
