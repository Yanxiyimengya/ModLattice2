import { finite, read as readField } from '../../../serialization/values';
import type {FeatureField,SettingKey} from './featureFields';
import {obj,list,word,block,int32} from './check';
import {validWeight} from './featureGroup';

export const plantLabels={
  height_distribution:'native.floraHeightDistribution',
  growth_direction:'native.floraGrowthDirection',
  age:'native.floraAge',
  head_blocks:'native.floraHeadBlocks',
  body_blocks:'native.floraBodyBlocks',
  allow_water:'native.floraAllowWater',
  ground_block:'native.floraGroundBlock',
  replaceable_blocks:'native.floraReplaceableBlocks',
  vegetation_feature:'native.floraVegetationFeature',
  depth:'native.floraDepth',
  vertical_range:'native.floraVerticalRange',
  horizontal_radius:'native.floraHorizontalRadius',
  vegetation_chance:'native.floraVegetationChance',
  extra_deep_block_chance:'native.floraExtraDeepBlockChance',
  extra_edge_column_chance:'native.floraExtraEdgeColumnChance',
  waterlogged:'native.floraWaterlogged',
  can_place_on_floor:'native.floraCanPlaceOnFloor',
  can_place_on_ceiling:'native.floraCanPlaceOnCeiling',
  can_place_on_wall:'native.floraCanPlaceOnWall',
  chance_of_spreading:'native.floraChanceOfSpreading',
  can_place_on:'native.floraCanPlaceOn',
  exposed_face:'native.floraExposedFace',
  placement_radius_around_floor:'native.floraPlacementRadiusAroundFloor',
  placement_probability_per_valid_position:'native.floraPlacementProbabilityPerValidPosition',
} as const;
const required={required:true},chance={min:0,max:1};
export const growthDirections=['UP','DOWN'] as const;
export const attachmentKeys=['can_place_on_floor','can_place_on_wall','can_place_on_ceiling'] as const;
export function plantFields(kind:string):FeatureField[] {
  const result:FeatureField[]=[];
  const add=(key:SettingKey,type:FeatureField['type'],args:Partial<FeatureField>={})=>result.push({key,type,...args});
  switch (kind) {
    case 'growing_plant_feature':
      add('height_distribution','weightedRange',{...required,initial:1});
      add('growth_direction','choice',{...required,choices:growthDirections});
      add('body_blocks','weightedBlock',required);
      add('head_blocks','weightedBlock',required);
      add('age','intRange',{initial:0});
      add('allow_water','boolean');
      break;
    case 'vegetation_patch_feature':
      add('vegetation_feature','feature',required);
      add('ground_block','block',required);
      add('replaceable_blocks','blocks',{...required,keepEmpty:true});
      add('surface','choice',{choices:['floor','ceiling']});
      add('depth','intRange',{...required,initial:1});
      add('vertical_range','integer',required);
      add('horizontal_radius','intRange',{...required,initial:1});
      for (const key of ['vegetation_chance','extra_deep_block_chance','extra_edge_column_chance'] as const)
        add(key,'decimal',chance);
      add('waterlogged','boolean');
      break;
    case 'multiface_feature':
      add('places_block','block',required);
      add('search_range','integer',{...required,min:1,max:64});
      for (const key of attachmentKeys) add(key,'boolean',required);
      add('chance_of_spreading','decimal',{...required,...chance});
      add('can_place_on','blocks');
      break;
    case 'partially_exposed_blob_feature':
      add('places_block','block',required);
      add('placement_radius_around_floor','integer',{...required,min:1,max:8});
      add('placement_probability_per_valid_position','decimal',{...required,...chance});
      // The official example documents "up" without enumerating accepted names.
      add('exposed_face','token',{choices:['up']});
      break;
  }
  return result;
}
export const integerSpan=(v:unknown)=>int32(v) ||
  obj(v) && int32(v.range_min) && int32(v.range_max) && v.range_min<=v.range_max;
export const plantWeights=(type?:string)=>type==='weightedRange'||type==='weightedBlock'||type==='radii';
export function entryLabel(v:unknown):string {
  if (word(v)) return v;
  const name=readField(v,'name');
  if (word(name)) return name;
  if (int32(v)) return String(v);
  return integerSpan(v)?readField(v,'range_min')+' … '+readField(v,'range_max'):'';
}
export function weightedEntries(spec:FeatureField,source:unknown) {
  if (!plantWeights(spec.type)) return;
  const rows=spec.type==='radii'?list(source).map(v=>[readField(v,'value'),readField(v,'weight')]):list(source);
  const range=spec.type==='weightedRange'||spec.type==='radii';
  const valid=(row:unknown)=>Array.isArray(row) && row.length===2 &&
    (range?integerSpan(row[0]):block(row[0])) && validWeight(row[1]);
  const total=rows.length && rows.every(valid)?rows.reduce((s:number,v)=>s+(finite(readField(v,1))??0),0):undefined;
  return {field:spec.key,type:range?'weightedRange' as const:'weightedBlock' as const,total,
    rows:rows.map((v,index)=>{
      const id=entryLabel(readField(v,0));
      const weight=total!==undefined?finite(readField(v,1)):undefined;
      return {index,id,...weight!==undefined&&total?{weight,share:weight/total}:{}};
    })};
}
