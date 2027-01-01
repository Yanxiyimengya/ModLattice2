import { isFiniteNumber, isObject, read as readField, record } from '../../../serialization/values';
import {dimensionInfo} from './dimension';
import {rootKey,type NativeKind} from './registry';
import {obj,list,word} from './check';
import {uiDefinitions} from './interface';
import {voxelInfo} from './voxel';

export interface NativeSummary {
  root:string;
  values:{key:string;value:string|number|boolean}[];
  axes:{axis:string;distribution:string;extent:string}[];
  weights:{name:string;weight:number}[];
  colors:{name:string;color:string}[];
}
const label=(v:unknown):string=>word(v)?v:isObject(v)&&word(v.name)?v.name:'';
const scalar=(v:unknown)=>typeof v==='string'?v.slice(0,120):isFiniteNumber(v)||typeof v==='boolean'?v:undefined;
function color(value:unknown) {
  if (word(value) && /^#[\da-f]{6}$/i.test(value)) return value;
  if (Array.isArray(value) && value.length===3 && value.every(v=>Number.isInteger(v)&&v>=0&&v<=255))
    return '#'+value.map(v=>v.toString(16).padStart(2,'0')).join('');
}
export function poolWeight(kind:NativeKind|undefined,row:unknown) {
  const n=kind==='templatePool'&&readField(row,'weight')===undefined?1:readField(row,'weight');
  const name=kind==='templatePool'?readField(row,'element','location')??readField(row,'element','element_type'):readField(row,'structure');
  return word(name)&&typeof n==='number'&&Number.isInteger(n)&&n>=1&&n<=200?n:undefined;
}
// A summary only reports literals present in the active native document. It
// never samples a world seed, evaluates Molang or executes a command.
export function nativeSummary(kind:NativeKind,doc:unknown):NativeSummary {
  const root=rootKey(kind,doc);
  const result:NativeSummary={root:root??'',values:[],axes:[],weights:[],colors:[]};
  const d=(root?readField(doc,root):doc)??{};
  const add=(key:string,value:unknown)=>{
    const v=scalar(value);
    if (v!==undefined && result.values.length<14) result.values.push({key:key.slice(0,96),value:v});
  };
  const weight=(name:unknown,n:unknown)=>{
    if (word(name) && typeof n==='number' && isFiniteNumber(n) && n>0)
      result.weights.push({name:name.slice(0,160),weight:n});
  };
  if (kind==='feature' || kind==='featureRule') {
    add('places_feature',readField(d,'description','places_feature')??readField(d,'places_feature'));
    add('placement_pass',readField(d,'conditions','placement_pass'));
    const distribution=record(readField(d,'distribution')??d);
    for (const key of ['iterations','scatter_chance','coordinate_eval_order']) add(key,distribution[key]);
    for (const axis of ['x','y','z']) {
      const position=distribution[axis];
      if (position===undefined) continue;
      const bounds=list(readField(position,'extent')).slice(0,2);
      const extent=bounds.length?bounds.map(scalar).join(' … '):String(scalar(position)??'');
      result.axes.push({axis,distribution:isObject(position)&&word(position.distribution)?position.distribution.slice(0,64):'',extent});
    }
    for (const key of ['count','discard_chance_on_air_exposure','structure_name','adjustment_radius','facing_direction',
      'ground_level','rotate_around_center','feature_to_snap','search_range','vertical_search_range','surface',
      'allow_non_air_placement','embed_in_surface','search_radius','min_required_upward_height_diff',
      'max_allowed_upward_height_diff','min_required_downward_height_diff','max_allowed_downward_height_diff',
      'allow_adjacent','bark_side_only','randomize_rotation','enforce_placement_rules','early_out_scheme','direction'])
      add(key,readField(d,key));
    if (root==='minecraft:multipart_block_column_feature') {
      for (const key of ['base_block','middle_block','frustum_block','tip_block']) add(key,label(readField(d,key))||undefined);
      add('height_range',obj(readField(d,'height_range'))?[readField(d,'height_range','range_min'),readField(d,'height_range','range_max')].filter(Number.isInteger).join(' … '):readField(d,'height_range'));
    }
    if (root==='minecraft:single_block_feature') for (const row of list(readField(d,'places_block'))) weight(label(readField(row,'block')),readField(row,'weight'));
    if (root==='minecraft:weighted_random_feature') for (const pair of list(readField(d,'features'))) weight(readField(pair,0),readField(pair,1));
    if (readField(d,'replace_rules')) add('replace_rules',list(readField(d,'replace_rules')).length);
  } else if (kind==='structureSet') {
    const p=record(readField(d,'placement'));
    for (const key of ['spacing','separation','spread_type','salt']) add(key,p[key]);
    for (const row of list(readField(d,'structures'))) weight(readField(row,'structure'),poolWeight(kind,row));
  } else if (kind==='templatePool') {
    add('fallback',readField(d,'fallback'));
    add('elements',list(readField(d,'elements')).length);
    for (const row of list(readField(d,'elements'))) weight(readField(row,'element','location')??readField(row,'element','element_type'),poolWeight(kind,row));
  } else if (kind==='jigsaw') {
    for (const key of ['start_pool','step','max_depth','terrain_adaptation','heightmap_projection']) add(key,readField(d,key));
    add('start_height',readField(d,'start_height','type')??readField(d,'start_height'));
  } else if (kind==='voxelShape') {
    const {count,bounds,clips}=voxelInfo(doc);
    add('boxes',count);
    if (bounds) {
      add('min',bounds.min.join(', '));
      add('max',bounds.max.join(', '));
      add('collision_clips',clips);
    }
  } else if (kind==='dimension') {
    add('generator_type',readField(d,'components','minecraft:generation','generator_type'));
    const info=dimensionInfo(doc);
    add('default_biome',info.defaultBiome);
    add('clouds',info.clouds);
    if (info.bounds) {
      const [min,max]=info.bounds;
      add('min',min);add('max',max);
      result.axes.push({axis:'Y',distribution:info.modern?'dimension_height':'dimension_bounds',extent:min+' ≤ Y < '+max});
    }
  } else if (kind==='biome') {
    const climate=readField(d,'components','minecraft:climate');
    add('temperature',readField(climate,'temperature'));
    add('downfall',readField(climate,'downfall'));
    const tags=list(readField(d,'components','minecraft:tags','tags')).filter(word);
    if (tags.length) add('tags',tags.join(' · '));
    for (const r of list(readField(d,'components','minecraft:replace_biomes','replacements'))) {
      add('dimension',readField(r,'dimension'));add('targets',list(readField(r,'targets')).filter(word).join(' · '));
      add('amount',readField(r,'amount'));add('noise_frequency_scale',readField(r,'noise_frequency_scale'));
    }
  } else if (kind==='structure') {
    add('size',list(readField(d,'size')).filter(Number.isInteger).join(' × '));
    add('entities',readField(d,'entities'));
    for (const key of ['palette','connectors','protected']) add(key,list(readField(d,key)).length);
  } else if (kind==='function') {
    const lines=typeof doc==='string'?doc.split(/\r?\n/):[];
    add('commands',lines.filter(s=>s.trim() && !s.trim().startsWith('#')).length);
  } else if (kind==='dialogue') {
    add('scenes',list(readField(d,'scenes')).length);
    add('buttons',list(readField(d,'scenes')).reduce<number>((n,v)=>n+list(readField(v,'buttons')).length,0));
  } else if (kind==='camera') {
    for (const k of ['inherit_from','control_scheme','pos_x','pos_y','pos_z','rot_x','rot_y','radius']) add(k,readField(d,k));
    for (const k of ['preset','distance','target_mode']) add(k,readField(d,'aim_assist',k));
    if (Array.isArray(readField(d,'aim_assist','angle'))) add('angle',list(readField(d,'aim_assist','angle')).map(scalar).join(' × '));
  } else if (kind==='aimCategories') {
    add('categories',list(readField(d,'categories')).length);
    for (const v of list(readField(d,'categories'))) add(isObject(v)&&word(v.name)?v.name:'priorities',
      Object.keys(readField(v,'priorities','blocks')??{}).length+Object.keys(readField(v,'priorities','entities')??{}).length);
  } else if (kind==='uiScreen') {
    add('namespace',readField(d,'namespace'));
    add('controls',uiDefinitions(kind,d).size);
    for (const {name,parent,type} of uiOutline(d)) add(name,parent?'@'+parent:type);
  } else if (kind==='uiTexture') {
    if (Array.isArray(readField(d,'base_size'))) add('base_size',list(readField(d,'base_size')).map(scalar).join(' × '));
    add('nineslice_size',Array.isArray(readField(d,'nineslice_size'))?list(readField(d,'nineslice_size')).map(scalar).join(', '):readField(d,'nineslice_size'));
    add('tiled',readField(d,'tiled'));
    if (Array.isArray(readField(d,'frames'))) add('frames',readField(d,'frames','length'));
  } else if (kind==='musicDefinitions'||kind==='blockCatalog'||kind==='uiVariables'||kind==='soundDefinitions'||kind==='biomeCatalog') {
    const entries=kind==='soundDefinitions'?readField(d,'sound_definitions'):kind==='biomeCatalog'?readField(d,'biomes'):d;
    add('entries',Object.keys(entries??{}).filter(k=>k!=='format_version').length);
  } else if (Array.isArray(d)) add('entries',d.length);
  else for (const [k,v] of Object.entries(d)) {
    if (k==='description'||k==='format_version') continue;
    if (Array.isArray(v)) add(k,v.length);
    else if (obj(v)) add(k,Object.keys(v).length);
    else add(k,v);
    if (result.values.length>=14) break;
  }
  if (kind!=='structure' && kind!=='function') {
    let budget=3000;
    function walk(v:unknown,path:string[],depth:number) {
      if (--budget<0 || depth>14 || result.colors.length>=10) return;
      const normalized=(kind==='uiScreen'||kind==='uiVariables') && Array.isArray(v) && [3,4].includes(v.length) &&
        v.every(n=>isFiniteNumber(n) && n>=0 && n<=1);
      const hex=color(normalized?v.slice(0,3).map(n=>Math.round(n*255)):v);
      if (hex && (typeof v==='string' || path.some(k=>k.includes('color')))) {
        result.colors.push({name:path.slice(-2).join(' / ').slice(0,96),color:hex});
      } else if (Array.isArray(v)||obj(v)) for (const key of Object.keys(v)) {
        if (budget<0 || result.colors.length>=10) break;
        walk(Reflect.get(v,key),[...path,key],depth+1);
      }
    }
    walk(d,[],0);
  }
  return result;
}

export function oreRules(d:unknown) {
  const rows:unknown[]=Array.isArray(readField(d,'replace_rules'))?list(readField(d,'replace_rules')):readField(d,'places_block')!==undefined?[d]:[];
  let any:number|undefined;
  const used=new Map<string,number>();
  return rows.map((row:unknown,index:number)=>{
    const place=label(readField(row,'places_block'));
    const replace=list(readField(row,'may_replace')).map(label);
    const unrestricted=!!place && readField(row,'may_replace')===undefined;
    const shadows=any;
    const covered:{id:string;index:number;at:number}[]=[];
    if (place && any===undefined) {
      if (unrestricted) any=index;
      else list(readField(row,'may_replace')).forEach((id,at)=>{
        // A descriptor with states is not equivalent to its bare block name.
        if (!word(id)) return;
        const first=used.get(id);
        if (first!==undefined) covered.push({id,index:first,at});
        else used.set(id,index);
      });
    }
    const editable=Array.isArray(readField(d,'replace_rules')) && word(readField(row,'places_block')) &&
      (unrestricted || Array.isArray(readField(row,'may_replace')) && list(readField(row,'may_replace')).every(word));
    const removable=editable && isObject(row) && Object.keys(row).every(k=>k==='places_block'||k==='may_replace') && rows.length>1;
    return {index,place,replace,unrestricted,editable,removable,shadows,covered};
  });
}
export function uiOutline(d:unknown,limit=12) {
  const result:{key:string;name:string;parent:string;type:string;children:number}[]=[];
  for (const key of Object.keys(d??{})) {
    if (result.length>=limit) break;
    if (key==='namespace'||key.startsWith('$')||!obj(readField(d,key))) continue;
    const [name,parent='']=key.split('@');
    const type=readField(d,key,'type');
    result.push({key,name,parent,type:word(type)?type:'',children:list(readField(d,key,'controls')).length});
  }
  return result;
}
