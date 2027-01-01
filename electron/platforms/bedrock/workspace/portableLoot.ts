import {isObject} from '../schema';
import type {JsonObject} from '../../../kernel';

export function portableLoot(table:JsonObject,item:(v:unknown)=>string,fail:(field:string)=>never){
  const obj=(v:unknown)=>isObject(v)?v:fail('loot object');
  const list=(v:unknown)=>Array.isArray(v)?v:fail('loot array');
  const kind=(v:unknown)=>String(v).replace(/^minecraft:/,'');
  const num=(v:unknown,min:number,max:number,int=false)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max&&(!int||Number.isInteger(v))?v:fail('loot number '+String(v));
  function range(v:unknown,max=256,integer=true){
    if(!isObject(v))return num(v,0,max,integer);
    if(Object.keys(v).some(k=>k!=='min'&&k!=='max'))return fail('loot range');
    const min=num(v.min,0,max,integer);
    return {type:'minecraft:uniform',min,max:num(v.max,min,max,integer)};
  }
  function conditions(row:JsonObject){
    if(row.conditions===undefined)return {};
    return {conditions:list(row.conditions).map(raw=>{
      const c=obj(raw),name=kind(c.condition),condition='minecraft:'+name;
      if(name==='killed_by_player'||name==='survives_explosion')return {condition};
      if(name==='random_chance')return {condition,chance:num(c.chance,0,1)};
      if(name==='random_chance_with_looting'){
        const chance=num(c.chance,0,1),extra=num(c.looting_multiplier,0,1);
        return {condition:'minecraft:random_chance_with_enchanted_bonus',enchantment:'minecraft:looting',
          unenchanted_chance:chance,enchanted_chance:{type:'minecraft:linear',base:chance+extra,per_level_above_first:extra}};
      }
      return fail('loot condition '+name);
    })};
  }
  function functions(row:JsonObject){
    if(row.functions===undefined)return {};
    return {functions:list(row.functions).map(raw=>{
      const f=obj(raw),name=kind(f.function),base={function:'minecraft:'+name,...conditions(f)};
      if(f.add!==undefined&&typeof f.add!=='boolean')return fail('loot add');
      switch(name){
        case 'set_count':return {...base,count:range(f.count,2147483647),add:f.add??false};
        case 'set_damage':return {...base,damage:range(f.damage,1,false),add:f.add??false};
        case 'looting_enchant':return {...base,function:'minecraft:enchanted_count_increase',enchantment:'minecraft:looting',
          count:range(f.count,2147483647,false),...(f.limit===undefined?{}:{limit:num(f.limit,0,2147483647,true)})};
        case 'furnace_smelt':return base;
        default:return fail('loot function '+name);
      }
    })};
  }
  return {type:'minecraft:generic',...functions(table),pools:list(table.pools).map(raw=>{
    const pool=obj(raw);
    return {rolls:range(pool.rolls??1),...pool.bonus_rolls===undefined?{}:{bonus_rolls:range(pool.bonus_rolls,256,false)},
      ...conditions(pool),...functions(pool),entries:list(pool.entries).map(value=>{
        const e=obj(value),type=kind(e.type);
        if(type!=='empty'&&type!=='item')return fail('loot entry '+type);
        return {type:'minecraft:'+type,weight:num(e.weight??1,1,2147483647,true),
          ...e.quality===undefined?{}:{quality:num(e.quality,-2147483648,2147483647,true)},
          ...conditions(e),...functions(e),...type==='item'?{name:item(e.name)}:{}};
      })};
  })};
}
