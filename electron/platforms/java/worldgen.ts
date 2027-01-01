import {resolveTerrain,type Terrain} from '../../worldgen/terrain';
import vanilla from '../../worldgen/vanilla-1.21.4.json';

const codec='modlattice_items:terrain';
export function javaTerrain(config:Terrain|undefined,min_y:number,height:number,biome:string){
  const j=config?.java??{};
  const preset=j.preset??'overworld';
  const nether=preset==='nether',end=preset==='end';
  const effects=j.effects??(nether?'the_nether':end?'the_end':'overworld');
  const type={
    ultrawarm:j.ultrawarm??nether,natural:j.natural??!(nether||end),piglin_safe:nether,respawn_anchor_works:nether,
    bed_works:!(nether||end),has_raids:!(nether||end),has_skylight:j.skylight??!nether,has_ceiling:j.ceiling??nether,
    coordinate_scale:j.coordinateScale??(nether?8:1),ambient_light:j.ambientLight??(nether?0.1:0),
    min_y,height,logical_height:nether?Math.min(128,height):height,infiniburn:'#minecraft:infiniburn_'+(nether?'nether':end?'end':'overworld'),
    effects:'minecraft:'+effects,fixed_time:j.fixedTime??(end?6000:nether?18000:undefined),
    monster_spawn_block_light_limit:nether?15:0,monster_spawn_light_level:nether?7:0
  };
  const fixed={type:'minecraft:fixed',biome};
  if(config?.mode==='noise'){
    const source=j.biomeSource??(nether?'nether':end?'end':'overworld');
    const biome_source=source==='fixed'?fixed:source==='end'?{type:'minecraft:the_end'}:
      {type:'minecraft:multi_noise',preset:'minecraft:'+source};
    return {type,generator:{type:'minecraft:noise',settings:'minecraft:'+preset,biome_source}};
  }
  const p=config&&resolveTerrain(config);
  const structures=j.structures??false,decoration=j.decoration??false;
  if(!p||p.mode==='flat'&&p.base-min_y<384&&!p.caves&&!p.ores.length&&!p.features.length&&!p.regions.length&&p.seaLevel===undefined){
    let remaining=p?p.base-min_y+1:1;
    const layers=[];
    for(const l of p?.layers??[]){
      if(!remaining)break;
      const depth=Math.min(l.depth,remaining);
      layers.unshift({height:depth,block:l.block});
      remaining-=depth;
    }
    if(remaining)layers.unshift({height:remaining,block:'minecraft:air'});
    const settings={biome,layers,structure_overrides:structures?undefined:[],lakes:false,features:decoration};
    return {type,generator:{type:'minecraft:flat',settings}};
  }
  const biome_source=p.regions.length?{type:codec,biomes:[biome,...p.regions.map(r=>r.biome)],
    thresholds:p.regions.map(r=>r.threshold),scale:p.biomeScale,seed:p.seed}:fixed;
  return {type,generator:{type:codec,biome_source,min_y,height,decoration,structures,terrain:p}};
}

export const knownBiome=(id:string)=>id.startsWith('minecraft:')&&vanilla.biome.includes(id.slice(10));
