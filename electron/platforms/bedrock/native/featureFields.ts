import { read as readField, text as stringValue } from '../../../serialization/values';
import {failure} from '../../../i18n';
import {capability,featureFormatBounds} from '../compatibility/bedrock';
import {context,requireAllowed,versionNumber,type TargetLike} from '../compatibility/target';
import type {Field} from '../references/graph';
import {id,list,obj,word} from './check';
import {featureKeys,isFeature,rootKey,type FeatureType} from './registry';
import {aggregateStops} from './featureGroup';
import {plantFields,plantLabels,plantWeights} from './featurePlants';
import {floatChanges,formulaChanges,geodeOrder,rockFields,rockLabels} from './featureGeology';
import {intRangeChanges,plainInterval,scalar,weightedChanges,type ValueUpdate} from './featureValues';
import {changeField,editFeature,moveElement,setToken} from './featureSource';
import {searchAxes,triple,orderedVolume,type Offset} from './featureSearch';
import {treeLabels} from './treeLabels';
import {treeChanges,treeOrder,treeRows,treeSettings} from './treeSettings';
import {partPlan,type PartChange} from './treeParts';
import {treeRoot} from './treeProfiles';

const column='multipart_block_column_feature',snap='snap_to_surface_feature';
export const columnParts=['base_block','middle_block','frustum_block','tip_block'] as const;
export const columnDirections=['UP','DOWN','NORTH','SOUTH','EAST','WEST'] as const;
const rangeKey='search_range',oldRange='vertical_search_range';
const definitions={
  ...treeLabels,...plantLabels,...rockLabels,
  places_feature:'native.featureNext',feature_to_snap:'native.featureNext',places_block:'native.featureBlockSource',
  feature_to_place:'native.featureNext',search_volume:'native.searchVolume',search_axis:'native.searchAxis',
  required_successes:'native.searchRequired',minimum_distance_below_surface:'native.searchDepth',
  search_radius:'native.featureHeightRadius',min_required_upward_height_diff:'native.featureMinUp',
  min_required_downward_height_diff:'native.featureMinDown',max_allowed_upward_height_diff:'native.featureMaxUp',
  max_allowed_downward_height_diff:'native.featureMaxDown',allow_adjacent:'native.featureAdjacent',
  bark_side_only:'native.featureBark',enforce_placement_rules:'native.featureEnforce',randomize_rotation:'native.featureRotation',
  may_replace:'native.featureReplaceable',may_place_on:'native.featureOn',tip_block:'native.featureTip',
  frustum_block:'native.featureFrustum',middle_block:'native.featureMid',base_block:'native.featureBase',
  direction:'native.featureGrowth',height_range:'native.featureHeightChoice',surface:'native.featureSnap',
  search_range:'native.featureSearch',vertical_search_range:'native.featureSearch',allow_air_placement:'native.featureDry',
  allow_non_air_placement:'native.featureSolid',allow_underwater_placement:'native.featureWet',
  allowed_surface_blocks:'native.featureSurfaces',embed_in_surface:'native.featureEmbed',
  structure_name:'native.featureStructure',adjustment_radius:'native.featureAdjust',facing_direction:'native.featureFace',
  rotate_around_center:'native.featureRotate',ground_level:'native.featureGround',
  features:'native.groupMembers',early_out:'native.groupEnd',
  grounded:'native.constraintGround',unburied:'native.constraintOpen',leveled:'native.constraintLevel',
  max_steepness:'native.constraintSlope',block_intersection:'native.constraintIntersect',
  block_allowlist:'native.constraintAllow',block_whitelist:'native.constraintAllow',
  only_check_intersection_for_motion_blocking_blocks:'native.constraintMotion',
} as const;
export const featureLabels=definitions;
export type SettingKey=keyof typeof definitions;
export type SettingType='feature'|'block'|'blocks'|'structure'|'boolean'|'choice'|'integer'|'range'|'references'|'weighted'|'marker'|'volume'
  |'intRange'|'weightedBlock'|'weightedRange'|'decimal'|'token'|'floatRange'|'formula'
  |'numbers'|'fractions'|'decorations'|'radii'|'chance';
export const featureRows=(type?:SettingType)=>type==='blocks'||type==='references'||type==='weighted'||plantWeights(type)||treeRows(type);
export interface FeatureField {
  parent?:string[];keepEmpty?:boolean;initial?:number|boolean;
  key:SettingKey;type:SettingType;required?:boolean;min?:number;max?:number;choices?:readonly string[];format?:string;
}
export const featurePath=(spec:FeatureField):string[]=>[...spec.parent??[],spec.key];
export const fieldValue=(body:unknown,spec:FeatureField)=>featurePath(spec).reduce<unknown>((v,k)=>readField(v,k),body);
export interface FeatureEdit {
  field:SettingKey;operation:'set'|'add'|'remove'|'clear'|'upgrade';index?:number;
  id?:string;choice?:string;enabled?:boolean;number?:number;range?:[number,number];
  min?:Offset;max?:Offset;
  expression?:string;
  parent?:string[];numerator?:number;denominator?:number;
  upgrade?:boolean;weight?:number;
}
export type FeatureChange={operation:'upgrade';field:'format_version'}|FeatureEdit|PartChange|
  {operation:'move';field:SettingKey;parent?:string[];index:number;to:number};
function chooseField(fields:FeatureField[],edit:{field:SettingKey;parent?:string[]}) {
  const parent=edit.parent;
  const matches=fields.filter(f=>f.key===edit.field && (parent===undefined || Array.isArray(parent) &&
    parent.length===f.parent?.length && parent.every((k,i)=>k===f.parent?.[i])));
  if (matches.length>1) throw failure('native.treeWhich');
  return matches[0];
}
const enabled=(target:TargetLike,field:string)=>capability(context(target),'feature.'+field).allowed;
export function featureFields(doc:unknown,target:TargetLike):FeatureField[] {
  const root=rootKey('feature',doc);
  if (!root || !obj(readField(doc,root))) return [];
  const type=root.slice(10) as FeatureType,d=readField(doc,root);
  const result:FeatureField[]=[];
  const add=(key:SettingKey,kind:SettingType,opts:Partial<FeatureField>={})=>result.push({key,type:kind,...opts});
  const min0={min:0};
  const required={required:true};
  const flag=(key:SettingKey,format?:string)=>{
    if (!format || capability(context(target,format),'feature.'+key).allowed) add(key,'boolean',format?{format}:{});
  };
  switch(type) {
    case 'tree_feature': return treeSettings(d,target);
    case 'search_feature':
      add('places_feature','feature',required);
      add('search_volume','volume',required);
      add('search_axis','choice',{...required,choices:searchAxes});
      add('required_successes','integer',{min:1,initial:1});
      break;
    case 'surface_relative_threshold_feature':
      add('feature_to_place','feature',required);
      add('minimum_distance_below_surface','integer',{initial:0});
      break;
    case 'height_difference_filter_feature':
      add('places_feature','feature',required);
      add('search_radius','integer',{...min0,...required});
      for (const key of ['min_required_upward_height_diff','max_allowed_upward_height_diff',
        'min_required_downward_height_diff','max_allowed_downward_height_diff'] as const) add(key,'integer',min0);
      break;
    case 'horizontal_tree_decoration_feature':
      add('places_block','block',required);
      flag('allow_adjacent');flag('bark_side_only');
      break;
    case 'multi_block_feature':
      add('places_block','block',required);
      flag('enforce_placement_rules');flag('randomize_rotation');
      add('may_replace','blocks');
      break;
    case column:
      for (const key of columnParts) add(key,'block',required);
      add('direction','choice',{choices:columnDirections});
      if (readField(d,'weighted_heights')===undefined)
        add('height_range',Number.isInteger(readField(d,'height_range'))?'integer':'range',{...required,min:1});
      add('may_replace','blocks');add('may_place_on','blocks');
      break;
    case snap: {
      const fresh=enabled(target,'search_range');
      add('feature_to_snap','feature',required);
      add(readField(d,rangeKey)!==undefined || fresh && readField(d,oldRange)===undefined?rangeKey:oldRange,'integer',required);
      add('surface','choice',{choices:['floor','ceiling','random_horizontal',...fresh?['wall']:[]]});
      flag('allow_air_placement');flag('allow_underwater_placement');
      if (fresh) flag('allow_non_air_placement');
      flag('embed_in_surface','1.26.20');
      if (enabled(target,'allowed_surface_blocks')) add('allowed_surface_blocks','blocks');
      break;
    }
    case 'structure_template_feature':
      add('structure_name','structure',required);
      add('adjustment_radius','integer',{...min0,max:16});
      add('facing_direction','choice',{choices:['north','east','south','west','random']});
      flag('rotate_around_center','1.26.20');
      if (enabled(target,'ground_level')) add('ground_level','integer',min0);
      if (obj(readField(d,'constraints'))) {
        const parent=['constraints'];
        add('grounded','marker',{parent});
        add('unburied','marker',{parent});
        if (enabled(target,'leveled')) {
          add('leveled','marker',{parent});
          if (obj(readField(d,'constraints','leveled'))) add('max_steepness','integer',{parent:[...parent,'leveled'],min:0,max:8,initial:2});
        }
        const row=readField(d,'constraints','block_intersection');
        add('block_intersection','marker',{parent});
        if (obj(row) && !(row.block_allowlist!==undefined && row.block_whitelist!==undefined)) {
          const at=[...parent,'block_intersection'];
          add(row.block_whitelist!==undefined?'block_whitelist':'block_allowlist','blocks',{parent:at,keepEmpty:true});
          const key='only_check_intersection_for_motion_blocking_blocks';
          if (enabled(target,key)) add(key,'boolean',{parent:at,initial:true});
        }
      }
      break;
    case 'aggregate_feature': case 'sequence_feature':
      add('features','references',required);
      if (type==='aggregate_feature') add('early_out','choice',{choices:aggregateStops});
      break;
    case 'weighted_random_feature':
      add('features','weighted',required);
      break;
  }
  if (result.length) return result;
  const plants=plantFields(type);
  return plants.length?plants:rockFields(type,d);
}
export function canUpgradeSnap(doc:unknown,target:TargetLike) {
  const d=readField(doc,'minecraft:'+snap);
  return Number.isInteger(readField(d,oldRange)) && readField(d,rangeKey)===undefined && enabled(target,'search_range');
}
export function blockName(v:unknown):string {
  const name=readField(v,'name');
  return word(v)?v:word(name)?name:'';
}
// A compact cross section is exact even for a very tall middle segment.
// The order is from the placement origin towards the tip, along direction.
export function columnSections(d:unknown,height:number) {
  if (!Number.isSafeInteger(height) || height<=0) return [];
  const sizes=[height>=3?1:0,Math.max(0,height-3),height>=2?1:0,1];
  return columnParts.flatMap((key,i)=>sizes[i]?[{key,count:sizes[i],id:blockName(readField(d,key))}]:[]);
}
export function columnBounds(d:unknown):[number,number]|undefined {
  const range=readField(d,'height_range');
  if (readField(d,'weighted_heights')!==undefined) return;
  if (typeof range==='number' && Number.isSafeInteger(range) && range>0) return [range,range];
  if (obj(range)&&typeof range.range_min==='number'&&typeof range.range_max==='number'&&Number.isSafeInteger(range.range_min)&&Number.isSafeInteger(range.range_max)&&
      range.range_min>0&&range.range_max>=range.range_min) return [range.range_min,range.range_max];
}
export function featureFieldPlan(doc:unknown,target:TargetLike,edit:FeatureEdit):ValueUpdate[] {
  const root=rootKey('feature',doc);
  const d=root && readField(doc,root);
  if (!root || !obj(d)) throw failure('native.featureChanged');
  const type=root.slice(10),field=edit.field;
  requireAllowed(capability(context(target,stringValue(readField(doc,'format_version'))),'feature.'+type));
  const spec=chooseField(featureFields(doc,target),edit);
  if (!spec) throw failure('native.featureChanged');
  const changes:ValueUpdate[]=[];
  const set=(keys:Field,value:unknown)=>{changes.push({keys,value})};
  const path:Field=[root,...featurePath(spec)];
  const original=fieldValue(d,spec);
  function only(...args:(keyof FeatureEdit)[]) {
    if (Object.entries(edit).some(([k,v])=>v!==undefined && k!=='field' && k!=='operation' && k!=='parent' &&
      !args.some(arg=>arg===k))) throw failure('native.featureChanged');
  }
  function upgrade(min:string) {
    if (!versionNumber(readField(doc,'format_version'))) throw failure('errors.noFormat');
    if (versionNumber(readField(doc,'format_version'))<versionNumber(min)) set(['format_version'],min);
  }
  if (type===snap && readField(d,oldRange)!==undefined && readField(d,rangeKey)!==undefined) throw failure('native.featureBothRange');
  if (edit.operation==='upgrade') {
    only();
    if (field!==oldRange || !canUpgradeSnap(doc,target)) throw failure('native.featureChanged');
    upgrade('1.26.50');
    set([root,rangeKey],readField(d,oldRange));set(path,undefined);
    return changes;
  }
  if (spec.type==='marker') {
    // Presence is an empty object in Bedrock. Never emit a boolean here.
    only(...(edit.operation==='set'?['enabled' as const]:[]));
    if (edit.operation==='set' && edit.enabled===true && original===undefined)
      return [{keys:path,value:field==='block_intersection'?{block_allowlist:['minecraft:air']}: {}}];
    if (!(edit.operation==='set' && edit.enabled===false || edit.operation==='clear') || !obj(original))
      throw failure('native.featureChanged');
    const keys=Object.keys(original);
    if (keys.length) {
      const blocks=original[keys[0]];
      if (field!=='block_intersection' || keys.length!==1 || !['block_allowlist','block_whitelist'].includes(keys[0])
        || !Array.isArray(blocks) || blocks.length>1 || blocks.length===1 && blocks[0]!=='minecraft:air')
        throw failure('native.constraintExtra');
    }
    return [{keys:path,value:undefined}];
  }
  if (edit.operation==='clear') {
    only();
    if (spec.required || original===undefined || featureRows(spec.type) || Array.isArray(original) ||
        obj(original) && !(spec.type==='intRange' && plainInterval(original)))
      throw failure('native.featureChanged');
    return [{keys:path,value:undefined}];
  }
  if (spec.format) {
    if (edit.upgrade) upgrade(spec.format);
    requireAllowed(capability(context(target,changes.length?spec.format:stringValue(readField(doc,'format_version'))),'feature.'+field));
  }
  const sequence=featureRows(spec.type);
  if (sequence) {
    if (original!==undefined && !Array.isArray(original)) throw failure('native.featureComplex');
    if (edit.operation==='add') {
      if (edit.index!==undefined) throw failure('native.featureChanged');
      path.push(list(original).length);
    } else {
      if (!original || edit.index===undefined || !Number.isSafeInteger(edit.index) || edit.index<0 || edit.index>=list(original).length)
        throw failure('native.featureChanged');
      path.push(edit.index);
      if (edit.operation==='remove') {
        only('index');
        if (original.length===1 && spec.required && !spec.keepEmpty) throw failure('native.nonempty');
        return [{keys:original.length===1 && !spec.keepEmpty?path.slice(0,-1):path,value:undefined}];
      }
    }
  }
  if (edit.operation!=='set' && !(sequence && edit.operation==='add')) throw failure('native.featureChanged');
  const selected=sequence?readField(original,path.at(-1)!):original;
  switch(spec.type) {
    case 'numbers':case 'chance':case 'fractions':case 'radii':case 'decorations':
      changes.push(...treeChanges(spec,path,selected,edit,only));
      break;
    case 'boolean':
      if (spec.format) only('enabled','upgrade');else only('enabled');
      if (typeof edit.enabled!=='boolean') throw failure('native.featureChanged');
      set(path,edit.enabled);break;
    case 'decimal': case 'integer': {
      only('number');
      const n=scalar(spec,edit.number,spec.type==='decimal');
      const updated={...d,[field]:n};
      if (type==='geode_feature') geodeOrder(updated,field);
      if (type==='tree_feature') treeOrder(d,spec,n);
      if (type==='height_difference_filter_feature') for (const side of ['upward','downward']) {
        const low='min_required_'+side+'_height_diff',high='max_allowed_'+side+'_height_diff';
        if (typeof updated[low]==='number' && typeof updated[high]==='number' && updated[low]>updated[high]) throw failure('native.heightThreshold',{low,high});
      }
      set(path,n);break;
    }
    case 'token':
      only('choice');
      if (typeof edit.choice!=='string' || !/^[a-z_]{1,80}$/.test(edit.choice)) throw failure('native.featureChanged');
      set(path,edit.choice);break;
    case 'choice':
      only('choice');
      if (!edit.choice || !spec.choices?.includes(edit.choice)) throw failure('native.featureChanged');
      set(path,edit.choice);break;
    case 'volume': {
      only('min','max');
      if (!triple(edit.min) || !triple(edit.max)) throw failure('native.searchCoordinates');
      if (!orderedVolume(edit)) throw failure('native.order');
      if (selected!==undefined && !obj(selected)) throw failure('native.featureComplex');
      if (!selected) set(path,{min:edit.min,max:edit.max});
      else for (const key of ['min','max'] as const) {
        const from=selected[key];
        if (from===undefined) set([...path,key],edit[key]);
        else if (!triple(from)) throw failure('native.featureComplex');
        else edit[key].forEach((n,i)=>{if (n!==from[i]) set([...path,key,i],n)});
      }
      break;
    }
    case 'range': {
      only('range');
      if (!Array.isArray(edit.range) || edit.range.length!==2 ||
        !edit.range.every(n=>Number.isInteger(n)&&n>=1&&n<=2147483647)||edit.range[0]>edit.range[1])
        throw failure('native.order');
      if (selected!==undefined && !obj(selected)) throw failure('native.featureComplex');
      const [range_min,range_max]=edit.range;
      if (!selected) set(path,{range_min,range_max});
      else {
        if (selected.range_min!==range_min) set([...path,'range_min'],range_min);
        if (selected.range_max!==range_max) set([...path,'range_max'],range_max);
      }
      break;
    }
    case 'formula':
      only('number','expression');
      changes.push(...formulaChanges(path,selected,edit));
      break;
    case 'floatRange':
      only('range');
      changes.push(...floatChanges(path,selected,edit.range));
      break;
    case 'intRange':
      only('number','range');
      if (field==='branch_start_offset_from_top' && (!edit.range || edit.range[0]===edit.range[1]))
        throw failure('native.treeBranchRange');
      changes.push(...intRangeChanges(spec,path,selected,edit));
      break;
    case 'weightedRange': case 'weightedBlock': case 'weighted': {
      if (spec.type==='weightedRange') only('index','number','range','weight');
      else only('index','id','weight');
      changes.push(...weightedChanges(spec,path,selected,edit));
      break;
    }
    default:
      only('id',...sequence?['index' as const]:[]);
      if (!id(edit.id)) throw failure('errors.identifier');
      if (obj(selected) && (spec.type==='block'||spec.type==='blocks') && word(selected.name))
        set([...path,'name'],edit.id);
      else if (selected!==undefined && typeof selected!=='string') throw failure('native.featureComplex');
      else set(path,edit.id);
  }
  // jsonc-parser cannot synthesize an absent array from an arbitrary index.
  if (sequence && original===undefined) return [{keys:path.slice(0,-1),value:[changes[0].value]}];
  return changes;
}

// Raise only to the documented threshold for this family. In particular,
// legacy scatter layouts stay below the separate distribution migration.
export function featureFormatUpgrade(doc:unknown,target:TargetLike) {
  const keys=featureKeys(doc);
  if (keys.length!==1 || !obj(readField(doc,keys[0])) || !versionNumber(readField(doc,'format_version'))) return;
  const type=keys[0].slice(10);
  if (!isFeature(type)) return;
  const bounds=featureFormatBounds(type);
  if (!bounds) return;
  const ctx=context(target);
  const body=readField(doc,keys[0]);
  let version=bounds.documented;
  let minimum=bounds.minimum;
  if (type==='structure_template_feature' && readField(body,'rotate_around_center')!==undefined ||
      type==='snap_to_surface_feature' && readField(body,'embed_in_surface')!==undefined)
    version=minimum='1.26.20';
  if (versionNumber(version)>versionNumber(ctx.version)) version=minimum;
  if (!version || versionNumber(version)<=versionNumber(readField(doc,'format_version')) ||
      !capability(context(ctx,version),'feature.'+type).allowed) return;
  return {from:String(readField(doc,'format_version')),to:version,required:versionNumber(readField(doc,'format_version'))<versionNumber(minimum)};
}

export function editFeatureField(source:string,target:TargetLike,edit:FeatureChange) {
  return editFeature(source,(raw,doc)=>{
    if (edit.field==='format_version') {
      const upgrade=featureFormatUpgrade(doc,target);
      if (!upgrade || edit.operation!=='upgrade' || Object.keys(edit).some(k=>k!=='operation'&&k!=='field'))
        throw failure('native.featureChanged');
      return changeField(raw,['format_version'],upgrade.to);
    }
    if (edit.operation==='addPart'||edit.operation==='removePart') {
      if (featureKeys(doc).length!==1 || !obj(readField(doc,treeRoot))) throw failure('native.featureChanged');
      requireAllowed(capability(context(target,stringValue(readField(doc,'format_version'))),'feature.tree_feature'));
      return partPlan(readField(doc,treeRoot),target,edit).reduce((s,c)=>changeField(s,c.keys,c.value),raw);
    }
    if (edit.operation!=='move')
      return featureFieldPlan(doc,target,edit as FeatureEdit).reduce((s,c)=>c.convert?
        setToken(s,c.keys,JSON.stringify(c.value)):changeField(s,c.keys,c.value),raw);
    const root=rootKey('feature',doc);
    const spec=chooseField(featureFields(doc,target),edit);
    if (!root || !spec || !featureRows(spec.type) ||
        Object.keys(edit).some(k=>!['operation','field','parent','index','to'].includes(k))) throw failure('native.featureChanged');
    requireAllowed(capability(context(target,stringValue(readField(doc,'format_version'))),'feature.'+root.slice(10)));
    const items=list(fieldValue(readField(doc,root),spec));
    if (![edit.index,edit.to].every(n=>Number.isSafeInteger(n)&&n>=0&&n<items.length) || edit.index===edit.to)
      throw failure('native.featureChanged');
    return moveElement(raw,[root,...featurePath(spec)],edit.index,edit.to);
  });
}
