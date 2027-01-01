import { read as readField, type Fields } from '../../../serialization/values';
import {versionNumber} from '../compatibility/target';
import {treeMinimum,aboveTrunk} from './treeDefaults';
import {msg} from '../../../i18n';
import type {Field} from '../references/graph';
import {block,id,int32,obj,type Check} from './check';
import {integerSpan} from './featurePlants';
import {validWeight} from './featureGroup';
import {treeRoot,treeProfile,treeChildren,treeNodes,treeTrunk,treeCanopy,treeDecoration,type TreeField} from './treeProfiles';

export const pairRange=(v:unknown)=>Array.isArray(v)&&v.length===2&&int32(v[0])&&int32(v[1])&&v[0]<=v[1];
export const chanceShape=(v:unknown)=>obj(v) && ('numerator' in v||'denominator' in v);
export const fraction=(a:unknown,b:unknown)=>int32(a)&&int32(b)&&a>=0&&b>0&&a<=b;
export function checkTree(c:Check,body:Fields) {
  const root=[treeRoot];
  const trunks=Object.keys(body).filter(treeTrunk),crowns=Object.keys(body).filter(treeCanopy);
  if (!trunks.length) c.add(root,msg('native.missing',{field:'trunk'}),true);
  for (const variants of [trunks,crowns]) if (variants.length>1)
    c.add(root,msg('native.ambiguous',{keys:variants.join(' / ')}),true,'unverified');
  if (body.trunk && body.random_spread_canopy) c.add([...root,'random_spread_canopy'],msg('native.treeBare'),true);
  if (!crowns.length && !body.fallen_trunk) c.add(root,msg('native.treeMissingCrown'),true);
  if (body.fallen_trunk && crowns.length) c.add([...root,crowns[0]],msg('native.treeFallen'),true);
  function checkChance(v:unknown,at:Field) {
    if (!chanceShape(v)) {
      if (at.includes('variation_chance') && versionNumber(c.target.version)>=versionNumber('1.26.70'))
        c.add(at,msg('native.treeFraction'));
      else c.add(at,msg('native.treeUnknownChance'),true,'unverified');
    }
    else if (!fraction(readField(v,'numerator'),readField(v,'denominator'))) c.add(at,msg('native.treeFraction'));
  }
  function checkValue(s:TreeField,v:unknown,at:Field) {
    const invalid=(type:string)=>c.add(at,msg('native.expected',{type}));
    switch (s.type) {
      case 'object':
        if (!obj(v)) invalid('object');
        else visit(treeChildren(s),v,at);
        break;
      case 'array': {
        if (!Array.isArray(v)) return invalid('array');
        if (v.length<(s.minItems??0) || s.key==='leaf_blocks' && !v.length) c.add(at,msg('native.nonempty'));
        const item=treeChildren(s)[0];
        v.forEach((entry:unknown,i:number)=>{
          if (s.key==='leaf_blocks') {
            if (!Array.isArray(entry)||entry.length!==2||!block(entry[0])||!validWeight(entry[1]))
              c.add([...at,i],msg('native.expected',{type:'[block, weight > 0]'}));
          } else checkValue(item,entry,[...at,i]);
        });
        break;
      }
      case 'integer':
        if (s.key==='trunk_width' && at.at(-2)==='mega_trunk' && (obj(v)||Array.isArray(v)))
          c.gate(at,'feature.mega_trunk_width_range');
        else c.range(at,v,s.min??-2147483648,s.max??2147483647,true);
        break;
      case 'decimal': c.range(at,v,s.min??-3.4028234663852886e38,s.max??3.4028234663852886e38);break;
      case 'intRange': {
        if (!integerSpan(v) && !pairRange(v)) return invalid('int_range');
        const [low,high]=Array.isArray(v)?v:obj(v)?[v.range_min,v.range_max]:[v,v];
        const min=treeMinimum(String(at.at(-2)),s.key);
        if (min!==undefined && low<min) c.add(at,msg('native.range',{min,max:2147483647}));
        if (s.key==='branch_start_offset_from_top' && low===high) c.add(at,msg('native.treeBranchRange'));
        break;
      }
      case 'block': if (!block(v)) invalid('block');break;
      case 'feature': if (!id(v)) invalid('feature');break;
      case 'chance': checkChance(v,at);break;
      case 'boolean': if (typeof v!=='boolean') invalid('boolean');break;
      case 'choice': c.one(at,v,s.choices??[]);break;
    }
  }
  function visit(fields:TreeField[],data:unknown,at:Field) {
    const parent=at.at(-1);
    if (parent===treeRoot || parent==='branch_canopy') {
      for (const name of ['poplar_trunk','poplar_canopy']) if (readField(data,name)!==undefined) c.gate([...at,name],'feature.poplar');
    }
    if (typeof parent==='string' && treeDecoration(parent) && readField(data,'decoration_blocks_sequence')!==undefined) {
      c.gate([...at,'decoration_blocks_sequence'],'feature.decoration_blocks_sequence');
      if (readField(data,'decoration_block')!==undefined || readField(data,'num_steps')!==undefined) c.add(at,msg('native.treeSequenceWins'),true);
    }
    if (parent==='canopy') {
      if (aboveTrunk(readField(data,'canopy_offset'))) c.add([...at,'canopy_offset'],msg('native.treeOffsetRisk'),true);
      if (readField(data,'variation_chance')===undefined || Array.isArray(readField(data,'variation_chance')) && !readField(data,'variation_chance','length'))
        c.add([...at,'variation_chance'],msg('native.treeVariationRisk'),versionNumber(c.target.version)<versionNumber('1.26.70'));
    }
    if ((parent==='canopy_offset'||parent==='branch_altitude_factor') && obj(data) && typeof data.min==='number' && typeof data.max==='number' && data.min>data.max)
      c.add(at,msg('native.order'));
    for (const s of treeNodes(fields,data)) {
      const value=readField(data,s.key);
      if (value===undefined) {
        if (s.required) c.add([...at,s.key],msg('native.missing',{field:s.key}));
      } else checkValue(s,value,[...at,s.key]);
    }
  }
  visit(treeProfile(c.target.version),body,root);
}
