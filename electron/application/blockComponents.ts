// Platform-independent block components. Native BP fields never enter the runtime descriptor.
export const storageKey='modlattice:storage';
export const machineKey='modlattice:machine';
export const roles=['input','progress','output','energy'] as const;
export type Role=typeof roles[number];
export interface MachineRecipe {input:string;take:number;output:string;give:number;steps:number;cost:number}
export interface MachineConfig {
  title:string;open:boolean;interval:number;capacity:number;generation:number;
  layout:Record<Role,number>;recipes:MachineRecipe[];
}
export function newMachine():MachineConfig{
  return {title:'Press',open:true,interval:1,capacity:1000,generation:2,
    layout:{input:10,progress:13,output:16,energy:22},
    recipes:[{input:'minecraft:cobblestone',take:1,output:'minecraft:stone',give:1,steps:100,cost:2}]};
}
const within=(value:unknown,min:number,max:number)=>typeof value==='number'&&Number.isInteger(value)&&min<=value&&value<=max;
const plain=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const identifier=(v:unknown)=>typeof v==='string'&&v.length<=128&&/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(v);
export function machineProblem(raw:unknown):string|undefined{
  if(!plain(raw))return machineKey;
  const fail=(field:string)=>machineKey+'.'+field;
  for(const key of Object.keys(raw))if(!Object.hasOwn(newMachine(),key))return fail(key);
  if(typeof raw.title!=='string'||!raw.title.trim()||raw.title.length>32||/[\x00-\x1f§]/.test(raw.title))return fail('title');
  if(typeof raw.open!=='boolean')return fail('open');
  if(!within(raw.interval,1,1200))return fail('interval');
  if(!within(raw.capacity,1,100000000))return fail('capacity');
  if(!within(raw.generation,0,Number(raw.capacity)))return fail('generation');
  const grid=raw.layout;
  if(!plain(grid)||Object.keys(grid).length!==roles.length||new Set(Object.values(grid)).size!==roles.length||
    roles.some(k=>!within(grid[k],0,26)))return fail('layout');
  if(!Array.isArray(raw.recipes)||raw.recipes.length<1||raw.recipes.length>64)return fail('recipes');
  const used=new Set<string>();
  for(const [i,r] of raw.recipes.entries()){
    const part='recipes.'+i;
    if(!plain(r)||Object.keys(r).length!==6)return fail(part);
    for(const k of ['input','output']){
      if(!identifier(r[k])||r[k]==='minecraft:air')return fail(part+'.'+k);
    }
    if(used.has(String(r.input)))return fail(part+'.input');
    used.add(String(r.input));
    for(const k of ['take','give'])if(!within(r[k],1,64))return fail(part+'.'+k);
    if(!within(r.steps,1,1000000))return fail(part+'.steps');
    if(!within(r.cost,0,Number(raw.capacity)))return fail(part+'.cost');
  }
}
export interface StorageConfig {rows:number;open:boolean;machine?:MachineConfig}
export const storageDefault:StorageConfig={rows:3,open:true};
export const storageMinimum='1.21.90';
export function storageProblem(components:Record<string,unknown>){
  if(Object.hasOwn(components,machineKey)){
    if(Object.hasOwn(components,storageKey))return machineKey+' + '+storageKey;
    return machineProblem(components[machineKey]);
  }
  if(!Object.hasOwn(components,storageKey))return;
  const raw=components[storageKey];
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return storageKey;
  const {rows,open}=raw as StorageConfig;
  for(const field of Object.keys(raw))if(field!=='rows'&&field!=='open')return storageKey+'.'+field;
  if(!Number.isInteger(rows)||rows<1||rows>6)return storageKey+'.rows';
  if(typeof open!=='boolean')return storageKey+'.open';
}
export function storageOf(components:Record<string,unknown>,fail:(key:string)=>never):StorageConfig|undefined{
  const issue=storageProblem(components);
  if(issue)return fail(issue);
  if(Object.hasOwn(components,machineKey)){
    const machine=components[machineKey] as MachineConfig;
    return {rows:3,open:machine.open,machine};
  }
  if(!Object.hasOwn(components,storageKey))return;
  const {rows,open}=components[storageKey] as StorageConfig;
  return {rows,open};
}
