import { read as readField } from '../../../serialization/values';
import {failure} from '../../../i18n';
import {obj} from './check';
import {oreRules} from './preview';
import {blockName,changeField,editFeature,moveElement} from './featureSource';

export const oreRoot='minecraft:ore_feature';
export const oreActions=['add','set','move','remove','exposure','count'] as const;
export interface OreEdit {
  action:typeof oreActions[number];
  index?:number;
  to?:number;
  places?:string;
  replace?:string[];
  any?:boolean;
  chance?:string;
  count?:number;
}

export function oreInfo(doc:unknown) {
  const d=readField(doc,oreRoot);
  if (!obj(d)) return;
  const modern=Array.isArray(d.replace_rules) && d.places_block===undefined && d.may_replace===undefined;
  const exposure=d.discard_chance_on_air_exposure;
  const editableExposure=exposure===undefined || Number.isFinite(exposure);
  return {modern,rows:oreRules(d),editableExposure,exposure:typeof exposure==='number'?exposure:null};
}

export function editOre(raw:string,edit:OreEdit) {
  return editFeature(raw,(source,data)=>{
    const state=oreInfo(data);
    if (!state || !oreActions.includes(edit.action)) throw failure('native.oreAction');
    const {action,index,to,places,replace,any,chance,count}=edit;
    if(action==='count'){
      if(Object.keys(edit).length!==2||!Number.isInteger(count)||count!<1)throw failure('native.oreAction');
      return changeField(source,[oreRoot,'count'],count);
    }
    if(count!==undefined)throw failure('native.oreAction');
    const writes=action==='set'||action==='add';
    if ((!writes && (places!==undefined || replace!==undefined || any!==undefined)) ||
        (action==='exposure')!==(chance!==undefined) || (action==='move')!==(to!==undefined) ||
        (action==='exposure' || action==='add')!==(index===undefined)) throw failure('native.oreAction');
    if (action==='exposure') {
      if (!state.editableExposure) throw failure('native.oreOpaque');
      if (typeof chance!=='string' || chance!=='default' && !/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(chance))
        throw failure('native.range',{min:0,max:1});
      return changeField(source,[oreRoot,'discard_chance_on_air_exposure'],chance==='default'?undefined:Number(chance));
    }
    if (!state.modern) throw failure('native.oreOpaque');
    const rows=state.rows;
    const at=[oreRoot,'replace_rules'];
    if (index!==undefined && (!Number.isInteger(index) || !rows[index])) throw failure('native.oreAction');
    if (action==='move') {
      if (!Number.isInteger(to) || !rows[to!] || index===to) throw failure('native.oreAction');
      return moveElement(source,at,index!,to!);
    }
    if (action==='remove') {
      if (rows.length<2) throw failure('native.oreAction');
      if (!rows[index!].removable) throw failure('native.oreOpaque');
      return changeField(source,[...at,index!],undefined);
    }
    if (any!==undefined && typeof any!=='boolean' || !blockName(places) || (any===true ? replace!==undefined :
      !Array.isArray(replace) || !replace.length || replace.length>256 || !replace.every(blockName) ||
        new Set(replace).size!==replace.length)) throw failure('native.oreInvalid');
    if (action==='add') return changeField(source,[...at,-1],{places_block:places,...(any?{}:{may_replace:replace})});
    const row=rows[index!];
    if (!row.editable) throw failure('native.oreOpaque');
    const field=[...at,index!];
    let result=changeField(source,[...field,'places_block'],places);
    if (row.unrestricted!==!!any || !any && JSON.stringify(row.replace)!==JSON.stringify(replace))
      result=changeField(result,[...field,'may_replace'],replace);
    return result;
  });
}
