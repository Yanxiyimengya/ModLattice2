// Keys are public minecraft: IDs. Values are native Bedrock names (first is emitted).
// Java uses the key unless its target profile specifies a different representation.
const names=(ids:string)=>Object.fromEntries(ids.split(' ').map(k=>[k,k])) as Record<string,string>;
export const scriptResources:Record<string,Record<string,string>>={
  particle:{
    flame:'basic_flame_particle',smoke:'basic_smoke_particle',lava:'lava_particle',
    crit:'basic_crit_particle critical_hit_emitter',portal:'basic_portal_particle',
    happy_villager:'villager_happy',explosion_emitter:'huge_explosion_emitter',
    snowflake:'snowflake_particle',end_rod:'endrod end_rod_particle',
    soul_fire_flame:'blue_flame_particle',dragon_breath:'dragon_breath_fire',
    heart:'heart_particle',electric_spark:'electric_spark_particle',bubble:'basic_bubble_particle',
    enchant:'enchanting_table_particle',explosion:'explosion_manual',splash:'water_splash_particle',
    campfire_cosy_smoke:'campfire_smoke_particle',campfire_signal_smoke:'campfire_tall_smoke_particle',
    totem_of_undying:'totem_particle'
  },
  sound:{
    'block.grass.break':'dig.grass','entity.experience_orb.pickup':'random.orb',
    'entity.arrow.shoot':'random.bow','entity.generic.explode':'random.explode',
    'entity.blaze.shoot':'mob.blaze.shoot','entity.wither.break_block':'mob.wither.break_block',
    'item.flintandsteel.use':'fire.ignite','block.fire.extinguish':'random.fizz',
    'block.amethyst_block.chime':'chime.amethyst_block','block.amethyst_block.hit':'hit.amethyst_block',
    'entity.player.levelup':'random.levelup','entity.item.pickup':'random.pop',
    'ui.button.click':'random.click','block.note_block.pling':'note.pling',
    ...names('item.firecharge.use')
  },
  effect:{
    ...names('absorption bad_omen blindness conduit_power darkness fire_resistance haste health_boost hunger infested instant_damage instant_health invisibility jump_boost levitation mining_fatigue nausea night_vision oozing poison raid_omen regeneration resistance saturation slow_falling slowness speed strength trial_omen water_breathing weakness weaving wind_charged wither'),
    hero_of_the_village:'village_hero'
  }
};
export const resourceIds=Object.fromEntries(Object.entries(scriptResources)
  .map(([kind,entries])=>[kind,Object.keys(entries).map(key=>'minecraft:'+key)]));
export const needsResources=(text:string)=>/\b(?:spawnParticle|playSound|addEffect|getEffect|removeEffect)\b/.test(text);
export const trialEffects=new Set(['infested','oozing','raid_omen','trial_omen','weaving','wind_charged']);
export function resourceKind(method:string){
  switch(method){
    case 'spawnParticle':return 'particle';
    case 'playSound':return 'sound';
    case 'getEffect':case 'removeEffect':case 'addEffect':return 'effect';
  }
}
export function publicId(kind:string,id:string){
  const key=id.replace(/^minecraft:/,''),table=scriptResources[kind];
  if(Object.hasOwn(table,key))return key;
  if(kind!=='effect')return Object.keys(table).find(k=>table[k].split(' ').includes(key));
}
