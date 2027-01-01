import {computed,ref,watch} from 'vue';
import {t,diagnostic,display} from '../../../electron/i18n';
import {documentJson} from '../../../electron/platforms/bedrock/bedrock';
import {inspectNative} from '../../../electron/platforms/bedrock/compatibility/inspect';
import {placementPreview,type PlacementEdit} from '../../../electron/platforms/bedrock/native/placement';
import {attach,attachmentFaces,conditionPath,conditions,modernPlacement,placementInfo,
  type Condition,type Face,type PlacementAction} from '../../../electron/platforms/bedrock/native/placementRules';
import {useNativePicker} from './resources';
import type {NativeEditor} from './editor';

export function usePlacement(e:NativeEditor) {
  const nativePicker=useNativePicker();
  const target=computed(()=>e.catalog.target??{version:''});
  const info=computed(()=>placementInfo(e.data?.data,target.value,e.catalog.objects));
  const picker=computed(()=>nativePicker(e.catalog,'block'));
  const show=ref(false),revision=ref<number>(),issue=ref('');
  const action=ref<PlacementAction>('add'),index=ref(0),face=ref<Face>('all');
  const name=ref(''),key=ref(''),value=ref(''),enabled=ref(false),clear=ref(false),raise=ref(false);
  const list=ref<string[]>([]);
  const current=computed(()=>info.value?.items[index.value]);
  const choices=computed(()=>current.value?.known??[]);
  const keys=computed(()=>[...new Set([...choices.value.map(k=>k.name),...Object.keys(current.value?.selected??{})])]
    .map(value=>({label:value,value})));
  const values=computed(()=>choices.value.find(k=>k.name===key.value)?.values.map(v=>({
    label:JSON.stringify(v),value:JSON.stringify(v)}))??[]);
  const isState=computed(()=>action.value==='state');
  const isRule=computed(()=>conditions.some(k=>k===action.value));
  const isList=computed(()=>attach(action.value) || action.value==='may_replace');
  const advanced=computed(()=>modernPlacement(action.value,face.value) && !clear.value && info.value?.older);
  const existing=computed(()=>{
    if (isState.value) return current.value?.selected?.[key.value];
    if (isRule.value) return conditionPath(action.value as Condition,face.value).reduce((v,k)=>v?.[k],e.data?.data);
  });
  const actions=computed<Record<PlacementAction,string>>(()=>({
    add:t('native.placementAdd'),set:t('native.placementName'),remove:t('native.placementRemove'),
    single:t('native.placementUnwrap'),weight:t('native.placementWeightEdit'),state:t('native.placementState'),
    may_replace:t('native.placementMayReplace'),may_attach_to:t('native.placementAllow'),may_not_attach_to:t('native.placementDeny'),
    min_sides_must_attach:t('native.placementSideCount'),auto_rotate:t('native.placementRotate'),randomize_rotation:t('native.placementRandom')
  }));
  const ruleOptions=computed(()=>conditions.filter(k=>info.value?.supported || !modernPlacement(k))
    .map(value=>({value,label:actions.value[value]})));
  const faces=computed(()=>attachmentFaces.filter(f=>f!=='diagonal' || info.value?.supported).map(value=>({value,label:value})));
  const input=computed<PlacementEdit>(()=>{
    const op=action.value;
    const base:PlacementEdit={action:op};
    if (advanced.value && raise.value) base.raiseFormat=true;
    if (!isRule.value && op!=='add') base.index=index.value;
    if (op==='add' || op==='set') base.name=name.value.trim();
    if (isState.value) base.state=key.value;
    if (attach(op)) base.face=face.value;
    if (clear.value) base.clear=true;
    else if (isList.value) base.valueJson=JSON.stringify(list.value.map(v=>v.trim()));
    else if (isState.value || op==='add' || op==='weight' || op==='min_sides_must_attach') base.valueJson=value.value.trim();
    else if (isRule.value) base.valueJson=JSON.stringify(enabled.value);
    return base;
  });
  const preview=computed(()=>{
    if (!show.value) return {};
    try {
      const text=e.placementChange(input.value,revision.value,true);
      const next=documentJson(e.path!,text);
      const error=inspectNative('feature',next,target.value,e.catalog.behaviorEngine,e.path,e.catalog.objects).find(i=>i.level==='error');
      return {json:action.value==='remove'?'':JSON.stringify(placementPreview(text,input.value)),
        warning:error?display(error.message):undefined};
    } catch (err) {return {error:display(diagnostic(err))}}
  });
  function reset() {
    issue.value='';
    const prev=existing.value;
    clear.value=isState.value && !values.value.length && prev!==undefined;
    raise.value=false;
    enabled.value=prev===true;
    list.value=Array.isArray(prev) && prev.length?prev.map(v=>typeof v==='string'?v:JSON.stringify(v)):
      typeof prev==='string'?[prev]:[''];
    name.value=action.value==='add'?'':current.value?.id??'';
    if (isState.value) value.value=values.value.find(v=>v.value===JSON.stringify(prev))?.value??values.value[0]?.value??'';
    else if (action.value==='min_sides_must_attach') value.value=String(prev??4);
    else value.value=action.value==='weight'?String(current.value?.weight??1):'1';
  }
  function open(op:PlacementAction,i=0,side:Face='all') {
    revision.value=e.state?.version;
    action.value=op;
    index.value=i;
    face.value=side;
    key.value=keys.value[0]?.value??'';
    reset();
    show.value=true;
  }
  function select(next:string) {
    if (isState.value) key.value=next;
    else if (conditions.some(k=>k===next)) {action.value=next as Condition;face.value='all';}
    else if (attachmentFaces.some(k=>k===next)) face.value=next as Face;
    reset();
  }
  function apply() {
    try {e.placementChange(input.value,revision.value);show.value=false;}
    catch(err){issue.value=display(diagnostic(err));}
  }
  watch(()=>e.path,()=>{show.value=false});
  return {info,picker,show,issue,action,face,name,key,value,enabled,clear,raise,list,current,keys,values,isState,isRule,isList,
    advanced,existing,actions,ruleOptions,faces,preview,open,select,apply};
}
