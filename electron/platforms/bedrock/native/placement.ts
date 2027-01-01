import { read as readField } from '../../../serialization/values';
import {failure} from '../../../i18n';
import {stateValue,type StateSource} from '../compatibility/blockStates';
import type {TargetLike} from '../compatibility/target';
import {obj} from './check';
import {blockName,changeField,editFeature,featureData,rawToken,setToken} from './featureSource';
import {attach,attachmentFaces,conditionPath,conditions,modernPlacement,placedPath,placementActions,placementInfo,
  placementRoot as root,weightedFormat,type PlacementAction,type Condition,type Face} from './placementRules';

export interface PlacementEdit {
  action:PlacementAction;
  index?:number;
  name?:string;
  state?:string;
  face?:Face;
  valueJson?:string;
  clear?:boolean;
  raiseFormat?:boolean;
}
const invalid=():never=>{throw failure('native.placementInput')};
function parse(input:unknown) {
  if (typeof input!=='string' || !input || input.length>4096) return invalid();
  try {return JSON.parse(input)}
  catch {return invalid()}
}
const simpleList=(v:unknown)=>Array.isArray(v) && v.length>0 && v.length<=256 && v.every(blockName) && new Set(v).size===v.length;

function editCondition(text:string,doc:unknown,key:Condition,edit:PlacementEdit) {
  const {face,clear,valueJson}=edit;
  const path=conditionPath(key,face);
  const parent=path.length>2?readField(doc,root,path[1]):readField(doc,root);
  if (parent!==undefined && !obj(parent)) throw failure('native.placementOpaque');
  const prev=parent?.[path.at(-1)!];
  const list=attach(key) || key==='may_replace';
  if (prev!==undefined && (list ?
      !(Array.isArray(prev) && prev.every(blockName) || attach(key) && blockName(prev)):
      typeof prev!==(key==='min_sides_must_attach'?'number':'boolean'))) throw failure('native.placementOpaque');
  if (clear) {
    if (prev===undefined || !parent) return invalid();
    const empty=path.length>2 && Object.keys(parent).length===1;
    return changeField(text,empty?path.slice(0,-1):path,undefined);
  }
  const value=parse(valueJson);
  if (list) {
    if (!simpleList(value)) throw failure('native.placementInvalidList');
    // Keep a scalar face if it was a scalar and still has exactly one ID.
    if (attach(key) && typeof prev==='string') return value.length===1?
      changeField(text,path,value[0]):setToken(text,path,JSON.stringify(value));
    if (JSON.stringify(value)===JSON.stringify(prev)) return text;
  } else if (key==='min_sides_must_attach') {
    if (!Number.isInteger(value) || value<1 || value>4) throw failure('native.range',{min:1,max:4});
  } else if (typeof value!=='boolean') return invalid();
  return changeField(text,path,value);
}

export function editPlacement(raw:string,target:TargetLike,edit:PlacementEdit,blocks?:StateSource) {
  return editFeature(raw,(source,doc)=>{
    const info=placementInfo(doc,target,blocks);
    const {action,index,name,state,face,clear,raiseFormat,valueJson}=edit;
    if (!info || !placementActions.includes(action)) return invalid();
    const condition=conditions.includes(action as Condition);
    const modern=modernPlacement(action,face);
    if (modern && !info.supported && !clear) throw failure('native.placementOld');
    const item=index===undefined?undefined:info.items[index];
    if (raiseFormat!==undefined && (!modern || !info.older || clear || raiseFormat!==true) ||
        (index!==undefined)!==(!condition && action!=='add') ||
        index!==undefined && (!Number.isInteger(index) || !item) ||
        attach(action)!==(face!==undefined) || face!==undefined && !attachmentFaces.includes(face) ||
        (state!==undefined)!==(action==='state') ||
        (name!==undefined)!==(action==='set' || action==='add') ||
        clear!==undefined && ((!condition && action!=='state') || clear!==true) ||
        (valueJson!==undefined)!==(!clear && (condition || action==='add' || action==='weight' || action==='state')))
      return invalid();
    if (name!==undefined && !blockName(name)) throw failure('native.placementNoBlock');
    const text=raiseFormat?changeField(source,['format_version'],weightedFormat):source;
    if (condition) return editCondition(text,doc,action as Condition,edit);

    const field=[root,'places_block'];
    const weighted=info.weighted;
    if (action==='add' || action==='weight') {
      const weight=parse(valueJson);
      if (!Number.isFinite(weight) || weight<=0 || !Number.isFinite(Math.fround(weight)) || Math.fround(weight)===0)
        throw failure('native.placementWeight');
      if (action==='weight') {
        if (!weighted) return invalid();
        return changeField(text,[...field,index!,'weight'],weight);
      }
      const next={block:name,weight};
      if (weighted) return changeField(text,[...field,-1],next);
      if (!info.items[0]?.regular) throw failure('native.placementOpaque');
      return setToken(text,field,'[{"block":'+rawToken(text,field)+',"weight":1},'+JSON.stringify(next)+']');
    }
    if (!item) return invalid();
    const path=placedPath(weighted,item.index);
    const block=path.reduce<unknown>((v,key)=>readField(v,key),doc);
    if (action==='remove') {
      if (!item.removable) throw failure('native.placementOpaque');
      return changeField(text,[...field,item.index],undefined);
    }
    if (action==='single') {
      if (!item.single) throw failure('native.placementOpaque');
      return setToken(text,field,rawToken(text,path));
    }
    if (action==='set') {
      if (!item.nameEditable) throw failure('native.placementOpaque');
      return changeField(text,typeof block==='string'?path:[...path,'name'],name);
    }
    if (action!=='state' || !state || !/^[a-z0-9_.:-]+$/.test(state)) return invalid();
    const present=Object.hasOwn(item.selected,state);
    if (clear) {
      if (!present || !stateValue(item.selected[state])) return invalid();
      return changeField(text,Object.keys(item.selected).length===1?[...path,'states']:[...path,'states',state],undefined);
    }
    const spec=item.known?.find(s=>s.name===state);
    const value=parse(valueJson);
    if (!spec) throw failure('native.stateMissing',{key:state,id:item.id});
    if (!stateValue(value) || !spec.values.includes(value))
      throw failure('native.stateValues',{id:item.id,key:state,values:JSON.stringify(spec.values)});
    if (typeof block==='string') {
      const descriptor='{"name":'+rawToken(text,path)+',"states":'+JSON.stringify({[state]:value})+'}';
      return setToken(text,path,descriptor);
    }
    if (present && !stateValue(item.selected[state])) throw failure('native.placementOpaque');
    return present && typeof item.selected[state]!==typeof value?
      setToken(text,[...path,'states',state],JSON.stringify(value)):changeField(text,[...path,'states',state],value);
  });
}

export function placementPreview(text:string,edit:PlacementEdit) {
  const doc=featureData(text);
  if (conditions.includes(edit.action as Condition)) return conditionPath(edit.action as Condition,edit.face)
    .reduce((v,key)=>v?.[key],doc);
  const field=doc[root].places_block;
  return Array.isArray(field)?field[edit.action==='add'?field.length-1:edit.index??0]:field;
}
