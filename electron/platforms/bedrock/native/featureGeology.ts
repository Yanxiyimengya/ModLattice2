import { finite, read as readField, type Fields } from '../../../serialization/values';
import {failure,msg} from '../../../i18n';
import {block,expression,finiteFloat,int32,list,obj,word,type Check} from './check';
import type {FeatureField,SettingKey,FeatureEdit} from './featureFields';
import type {ValueUpdate} from './featureValues';
import type {Field} from '../references/graph';
import {isCarver} from './registry';
import {checkFormula,versionedFormula} from './scatter';

export const rockLabels={
  filler:'native.rockFiller',
  inner_layer:'native.rockInnerLayer',
  alternate_inner_layer:'native.rockAlternateInnerLayer',
  middle_layer:'native.rockMiddleLayer',
  outer_layer:'native.rockOuterLayer',
  inner_placements:'native.rockInnerPlacements',
  min_outer_wall_distance:'native.rockMinOuterWallDistance',
  max_outer_wall_distance:'native.rockMaxOuterWallDistance',
  min_distribution_points:'native.rockMinDistributionPoints',
  max_distribution_points:'native.rockMaxDistributionPoints',
  min_point_offset:'native.rockMinPointOffset',
  max_point_offset:'native.rockMaxPointOffset',
  max_radius:'native.rockMaxRadius',
  crack_point_offset:'native.rockCrackPointOffset',
  generate_crack_chance:'native.rockGenerateCrackChance',
  base_crack_size:'native.rockBaseCrackSize',
  noise_multiplier:'native.rockNoiseMultiplier',
  use_potential_placements_chance:'native.rockUsePotentialPlacementsChance',
  use_alternate_layer0_chance:'native.rockUseAlternateLayer0Chance',
  placements_require_layer0_alternate:'native.rockPlacementsRequireLayer0Alternate',
  invalid_blocks_threshold:'native.rockInvalidBlocksThreshold',
  ore_block:'native.rockOreBlock',
  max_empty_corners:'native.rockMaxEmptyCorners',
  fill_with:'native.rockFillWith',
  replace_air_with:'native.rockReplaceAirWith',
  width_modifier:'native.rockWidthModifier',
  height_limit:'native.rockHeightLimit',
  skip_carve_chance:'native.rockSkipCarveChance',
  y_scale:'native.rockYScale',
  horizontal_radius_multiplier:'native.rockHorizontalRadiusMultiplier',
  vertical_radius_multiplier:'native.rockVerticalRadiusMultiplier',
  floor_level:'native.rockFloorLevel',
} as const;
export const geodeLayers=['outer_layer','middle_layer','inner_layer','alternate_inner_layer','filler'] as const;
const pairs=[['min_outer_wall_distance','max_outer_wall_distance'],['min_distribution_points','max_distribution_points'],
  ['min_point_offset','max_point_offset']] as const;
const carverRanges=['y_scale','horizontal_radius_multiplier','vertical_radius_multiplier','floor_level'] as const;
const keys=[['min','max'],['range_min','range_max']] as const;
export function floatBounds(value:unknown) {
  if (!obj(value)) return;
  const matches=keys.filter(row=>row.some(k=>Object.hasOwn(value,k)));
  if (matches.length!==1) return;
  const [low,high]=matches[0];
  return finiteFloat(value[low]) && finiteFloat(value[high])?{low,high,min:value[low],max:value[high]}:undefined;
}
export function rockFields(type:string,d:unknown) {
  const result:FeatureField[]=[];
  const add=(key:SettingKey,type:FeatureField['type'],args:Partial<FeatureField>={})=>result.push({key,type,...args});
  const required={required:true};
  if (type==='geode_feature') {
    for (const k of geodeLayers) add(k,'block',required);
    add('inner_placements','blocks');
    for (const [minKey,maxKey] of pairs) {
      const offset=minKey==='min_point_offset';
      add(minKey,'integer',{...required,min:offset?0:1,max:10});
      add(maxKey,'integer',{...required,min:offset?0:1,max:offset?10:20});
    }
    add('max_radius','integer',required);
    add('crack_point_offset','integer',{...required,min:0,max:10});
    add('base_crack_size','decimal',{...required,min:0,max:5});
    add('noise_multiplier','decimal',required);
    for (const k of ['generate_crack_chance','use_potential_placements_chance','use_alternate_layer0_chance'] as const)
      add(k,'decimal',{...required,min:0,max:1});
    add('placements_require_layer0_alternate','boolean',required);
    add('invalid_blocks_threshold','integer',required);
  } else if (type==='fossil_feature') {
    add('ore_block','block',required);
    add('max_empty_corners','integer',required);
  } else if (isCarver('minecraft:'+type)) {
    add('fill_with','block');
    if (type==='underwater_cave_carver_feature') add('replace_air_with','block');
    add('width_modifier','formula');
    add('skip_carve_chance','integer',{min:1});
    add('height_limit','integer');
    // Features.html gives a type but no JSON example for these four values.
    // Edit known numeric endpoints in place. Do not invent a serialization.
    for (const k of carverRanges) if (floatBounds(readField(d,k))) add(k,'floatRange');
  }
  return result;
}
export function checkGeology(c:Check,root:string,d:Fields) {
  const kind=root.slice(10);
  for (const spec of rockFields(kind,d)) {
    const k=spec.key,v=d[k],at=[root,k];
    if (v===undefined&&!spec.required) continue;
    switch (spec.type) {
      case 'block': c.require([root],k,v,block);break;
      case 'blocks': c.array(at,v).forEach((item,i)=>{
        if (!block(item)) c.add([...at,i],msg('native.expected',{type:'block'}));
      });break;
      case 'integer': c.range(at,v,spec.min??-2147483648,spec.max??2147483647,true);break;
      case 'decimal': c.range(at,v,spec.min??-3.4028234663852886e38,spec.max??3.4028234663852886e38);break;
      case 'boolean': c.require([root],k,v,x=>typeof x==='boolean');break;
      case 'formula': if (!checkFormula(c,v,at)) c.add(at,msg('native.expected',{type:'Molang'}));break;
    }
  }
  if (kind==='geode_feature') for (const [a,b] of pairs) {
    if (int32(d[a]) && int32(d[b]) && d[a]>d[b]) c.add([root,a],msg('native.order'));
  }
  if (isCarver(root)) {
    if (kind!=='underwater_cave_carver_feature' && d.replace_air_with!==undefined)
      c.add([root,'replace_air_with'],msg('native.unknown',{name:'replace_air_with'}),true,'unverified');
    for (const k of carverRanges) if (d[k]!==undefined) {
      const bounds=floatBounds(d[k]);
      if (!bounds) c.add([root,k],msg('native.rockUnverified'),true,'unverified');
      else if (bounds.min>bounds.max) c.add([root,k],msg('native.order'));
    }
  }
}
export function geodeOrder(d:unknown,key:SettingKey) {
  for (const [a,b] of pairs) if ((key===a||key===b) && (finite(readField(d,a))??NaN)>(finite(readField(d,b))??NaN)) throw failure('native.order');
}
export function geologyInfo(root:string,d:unknown) {
  if (root==='minecraft:geode_feature') {
    const layers=geodeLayers.map(key=>{
      const v=readField(d,key);
      const id=word(v)?v:obj(v)&&word(v.name)?v.name:'';
      return {key,id};
    });
    return {layers,innerPlacements:list(readField(d,'inner_placements')).length};
  }
  if (isCarver(root)) return {pass:'pregeneration_pass',belowSeaLevel:root==='minecraft:underwater_cave_carver_feature',
    nether:root==='minecraft:nether_cave_carver_feature',
    ...(obj(d)&&int32(d.skip_carve_chance)&&d.skip_carve_chance>0?{skipDenominator:d.skip_carve_chance}:{})};
}
export function formulaChanges(keys:Field,from:unknown,edit:FeatureEdit):ValueUpdate[] {
  const value=edit.expression??edit.number;
  if (edit.expression!==undefined && (!word(edit.expression)||edit.expression.length>4096||edit.number!==undefined)
    || edit.expression===undefined && !finiteFloat(edit.number)) throw failure('native.featureChanged');
  if (versionedFormula(from) && word(value)) return [{keys:[...keys,'expression'],value}];
  if (from!==undefined && !expression(from)) throw failure('native.featureComplex');
  return [{keys,value,...from!==undefined && typeof from!==typeof value?{convert:true}:{}}];
}
export function floatChanges(keys:Field,from:unknown,range:unknown):ValueUpdate[] {
  const b=floatBounds(from);
  if (!b) throw failure('native.featureComplex');
  if (!Array.isArray(range) || range.length!==2 || !finiteFloat(range[0]) || !finiteFloat(range[1])) throw failure('native.featureChanged');
  if (range[0]>range[1]) throw failure('native.order');
  return [b.low,b.high].flatMap((key,index)=>readField(from,key)===range[index]?[]:[{keys:[...keys,key],value:range[index]}]);
}
