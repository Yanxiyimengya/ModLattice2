import {gameVersion,javaTarget,type JavaVersion} from '../../application/itemTargets';
import {publicId,scriptResources,trialEffects} from '../../application/scriptResources';

// The registry is consulted at execution too, for IDs computed in script code.
export function scriptMediaIds(mc:JavaVersion){
  const old=javaTarget(mc).pack<7;
  const overrides:Record<string,string>=old?{
    snowflake:'item_snowball','block.amethyst_block.chime':'block.note_block.chime',
    'block.amethyst_block.hit':'block.glass.hit'
  }:{};
  const map=(kind:string)=>{
    const ids:Record<string,string>={};
    for(const [key,names] of Object.entries(scriptResources[kind])){
      const target=(kind==='particle'?'minecraft:':'')+(overrides[key]??key);
      for(const name of (overrides[key]?key+' '+names:names).split(' ')){
        if(name===key&&!overrides[key])continue;
        ids[name]=ids['minecraft:'+name]=target;
      }
    }
    return ids;
  };
  return {particle:map('particle'),sound:map('sound')};
}

export function resourceIssue(kind:string,id:string,mc:JavaVersion=gameVersion,common=true,particles?:ReadonlySet<string>){
  const fail=(why:string)=>mc+' · '+kind+' '+id+' · '+why;
  if(!/^(?:[a-z0-9_.-]+:)?[a-z0-9_./-]+$/.test(id))return fail('invalid ID');
  if(id.includes(':')&&!id.startsWith('minecraft:')){
    if(kind==='particle'&&particles&&!particles.has(id))return fail('missing particle on this target');
    return;
  }
  const key=publicId(kind,id);
  if(!key)return common?fail('unknown common ID'):undefined;
  const since=key==='soul_fire_flame'?16:key==='electric_spark'?17:key==='darkness'?19:
    trialEffects.has(key)?21:14;
  if(Number(mc.split('.')[1])<since)return fail('requires Java 1.'+since+'+');
}
