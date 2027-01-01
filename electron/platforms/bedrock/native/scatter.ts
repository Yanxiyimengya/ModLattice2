import { isFiniteNumber, read as readField } from '../../../serialization/values';
import {applyEdits,findNodeAtLocation,parseTree,type Edit,type Node} from 'jsonc-parser';
import {documentJson,patch} from '../bedrock';
import {context,release,versionNumber,checkVersion,platformIssue,type TargetLike} from '../compatibility/target';
import {failure,msg} from '../../../i18n';
import type {Field} from '../references/graph';
import {Check,expression,id,obj,word} from './check';
import {featureKeys} from './registry';

export const scatterRoot='minecraft:scatter_feature';
export const ruleRoot='minecraft:feature_rules';
export const nestedFormat='1.21.20';
export const distributions=['uniform','gaussian','inverse_gaussian','triangle','fixed_grid','jittered_grid'];
export const coordinateOrders=['xyz','xzy','yxz','yzx','zxy','zyx'];
export const axes=['x','y','z'] as const;
export const scatterParams=['iterations','scatter_chance','coordinate_eval_order',...axes] as const;
export const scatterActions=['upgrade','initialize','project_input_to_floor',...scatterParams] as const;
export type ScatterEdit={action:typeof scatterActions[number];valueJson?:string;clear?:boolean};
const maximum=2147483647;
const typed=(v:unknown)=>obj(v) && word(v.expression) && typeof v.version==='number' && Number.isInteger(v.version) &&
  v.version>=-32768 && v.version<=32767;
const validExpression=(v:unknown)=>expression(v) || typed(v);
export {typed as versionedFormula};
export function checkFormula(c:Check,value:unknown,path:Field) {
  if (typed(value) && (versionNumber(c.target.version)<versionNumber('1.21.130') ||
    versionNumber(c.target.format)<versionNumber('1.21.10')))
    c.add(path,msg('native.molangObject'),true,'unverified');
  return validExpression(value);
}
const isGrid=(v:unknown)=>v==='fixed_grid' || v==='jittered_grid';

// Store 1.26.7101 interprets numeric rule chances in percent. Older targets
// retain their documented 0..1 contract until tested on those clients.
export const percentRule=(target:TargetLike)=>versionNumber(context(target).version)>=versionNumber('1.26.70');
export function checkScatter(c:Check,d:unknown,p:Field) {
  if (!obj(d)) return c.add(p,msg('native.expected',{type:'distribution'}));
  const formula=(value:unknown,path:Field)=>checkFormula(c,value,path);
  if (!formula(d.iterations,[...p,'iterations'])) c.add([...p,'iterations'],msg('native.missing',{field:'iterations'}));
  if (typeof d.iterations==='number') c.range([...p,'iterations'],d.iterations,0,maximum);
  if (d.coordinate_eval_order!==undefined) c.one([...p,'coordinate_eval_order'],d.coordinate_eval_order,coordinateOrders);
  const chance=d.scatter_chance,at=[...p,'scatter_chance'];
  if (obj(chance) && ('numerator' in chance || 'denominator' in chance)) {
    for (const k of ['numerator','denominator']) c.range([...at,k],chance[k],1,maximum,true);
    if (isFiniteNumber(chance.numerator) && isFiniteNumber(chance.denominator) && chance.numerator>chance.denominator) c.add(at,msg('native.order'));
    if ('expression' in chance) c.add(at,msg('native.ambiguous',{keys:'expression / numerator'}));
  } else if (chance!==undefined) {
    if (typeof chance==='number' && p[0]===ruleRoot && percentRule(c.target)) {
      if (chance===0) c.add(at,msg('native.ruleZero'));
      else if (chance>0 && chance<=1) c.add(at,msg('native.rulePercent',{value:chance}),true);
      else c.range(at,chance,0,100);
    } else if (typeof chance==='number') c.range(at,chance,0,p[0]===ruleRoot?1:100);
    else if (!formula(chance,at)) c.add(at,msg('native.expected',{type:'Molang / numerator + denominator'}));
  }
  for (const k of axes) {
    const axis=d[k],at=[...p,k];
    if (formula(axis,at)) {
      if (obj(axis) && ('extent' in axis || 'distribution' in axis))
        c.add(at,msg('native.ambiguous',{keys:'expression / extent'}));
      continue;
    }
    if (!obj(axis)) { c.add(at,msg('native.missing',{field:k})); continue; }
    c.one([...at,'distribution'],axis.distribution,distributions);
    const v=axis.extent;
    if (!Array.isArray(v) || v.length!==2 || !v.every((n,i)=>formula(n,[...at,'extent',i])))
      c.add([...at,'extent'],msg('native.expected',{type:'[min, max]'}));
    else if (v.every(Number.isFinite) && v[0]>v[1]) c.add([...at,'extent'],msg('native.order'));
    if (axis.step_size!==undefined) c.range([...at,'step_size'],axis.step_size,1,maximum,true);
    if (axis.grid_offset!==undefined) c.range([...at,'grid_offset'],axis.grid_offset,0,maximum,true);
    if (!isGrid(axis.distribution) && (axis.step_size!==undefined || axis.grid_offset!==undefined))
      c.add(at,msg('native.gridOnly'),true);
  }
}

const scalar=(v:unknown)=>isFiniteNumber(v)?v:word(v)?v.slice(0,128):typed(v)?String(readField(v,'expression')).slice(0,128):null;
function axisInfo(key:typeof axes[number],v:unknown) {
  const raw=readField(v,'extent'),distribution=readField(v,'distribution');
  const pair=Array.isArray(raw) && raw.length===2?raw:[v,v];
  const extent=pair.map(scalar);
  return {key,mode:word(distribution)?distribution.slice(0,48):typeof v==='number'?'fixed':validExpression(v)?'expression':'invalid',
    extent,grid:isGrid(readField(v,'distribution')),step:scalar(readField(v,'step_size')),offset:scalar(readField(v,'grid_offset'))};
}

// Summarize the fields exactly as authored. Extents are offsets. There is no
// evaluation of Molang, placement passes, biome filters or world randomness.
export function scatterInfo(doc:unknown,target:TargetLike) {
  if (!obj(doc)) return;
  const rule=obj(doc[ruleRoot]);
  if (rule?featureKeys(doc).length!==0:featureKeys(doc).length!==1 || !obj(doc[scatterRoot])) return;
  const root=rule?ruleRoot:scatterRoot,body=doc[root];
  if (!obj(body)) return;
  const fields=scatterParams.filter(k=>Object.hasOwn(body,k));
  const nested=Object.hasOwn(body,'distribution');
  const layout=fields.length && (rule || nested)?'mixed':rule && !nested?'absent':nested?'nested':'legacy';
  const params=nested?readField(body,'distribution'):body;
  const format=typeof doc.format_version==='string'?doc.format_version:'';
  const ctx=context(target,format),version=versionNumber(format),minimum=versionNumber(nestedFormat);
  const supported=!!release(ctx.version) && !platformIssue(ctx) && !checkVersion(format,ctx.version);
  const valid=new Check(ctx);
  if (layout!=='absent') checkScatter(valid,params,nested?[root,'distribution']:[root]);
  const clean=layout!=='mixed' && !valid.findings.some(v=>v.level==='error');
  const upgrade=!rule && supported && clean && id(readField(body,'places_feature')) && id(readField(body,'description','identifier')) &&
    versionNumber(ctx.version)>=minimum && (version<minimum || !nested);
  const chance=readField(params,'scatter_chance'),order=readField(params,'coordinate_eval_order');
  return {root,layout,format,supported,clean,upgrade,upgradeFormat:upgrade?(version<minimum?nestedFormat:format):null,
    move:upgrade && !nested?fields:[],order:word(order)?order.slice(0,12):'xzy',
    iterations:scalar(readField(params,'iterations')),
    chance:obj(chance) && Number.isInteger(chance.numerator) && Number.isInteger(chance.denominator)?
      chance.numerator+' / '+chance.denominator:scalar(chance),
    project:!rule && readField(body,'project_input_to_floor')===true,axes:axes.map(k=>axisInfo(k,readField(params,k)))};
}
export type ScatterInfo=NonNullable<ReturnType<typeof scatterInfo>>;

const slice=(src:string,n:Node)=>src.slice(n.offset,n.offset+n.length);
// Move exact property tokens, including numeric spelling and strings, to the
// distribution object. Unknown members stay at their previous parent level.
function upgrade(source:string,info:ScatterInfo) {
  const tree=parseTree(source);
  if (!tree || !info.upgrade || !info.upgradeFormat) throw failure('native.scatterBlocked');
  const format=findNodeAtLocation(tree,['format_version']),body=findNodeAtLocation(tree,[scatterRoot]);
  if (!format || !body?.children?.length) throw failure('native.scatterBlocked');
  const edits:Edit[]=[];
  if (info.format!==info.upgradeFormat)
    edits.push({offset:format.offset,length:format.length,content:JSON.stringify(info.upgradeFormat)});
  if (info.move.length) {
    const group=body.children.filter(n=>info.move.includes(n.children?.[0].value));
    if (!group.length || group.length!==info.move.length) throw failure('native.scatterBlocked');
    const multiline=slice(source,body).includes('\n');
    const line=source.includes('\r\n')?'\r\n':'\n';
    const newline=multiline?line:'';
    const first=body.children[0],last=body.children.at(-1)!;
    const indent=multiline?source.slice(source.lastIndexOf('\n',first.offset)+1,first.offset).match(/^\s*/)?.[0]??'':'';
    const unit=indent.includes('\t')?'\t':' '.repeat(Math.max(1,Math.min(8,Math.floor(indent.length/2)||2)));
    const outer=multiline?newline+indent:' ',inner=multiline?outer+unit:' ';
    const moved=group.map(n=>multiline?slice(source,n).replace(/\n/g,'\n'+unit):slice(source,n)).join(','+inner);
    const content=body.children.flatMap(n=>n===group[0]?['"distribution": {'+inner+moved+outer+'}']:
      group.includes(n)?[]:[slice(source,n)]).join(','+outer);
    edits.push({offset:first.offset,length:last.offset+last.length-first.offset,content});
  }
  return applyEdits(source,edits);
}

function editableValue(key:string,value:unknown) {
  if (!obj(value)) return value===undefined || validExpression(value) || key==='project_input_to_floor' && typeof value==='boolean';
  if (typed(value)) return false;
  if (key==='scatter_chance') return Object.keys(value).every(k=>k==='numerator'||k==='denominator');
  if (!axes.some(k=>k===key) || !Object.keys(value).every(k=>['distribution','extent','step_size','grid_offset'].includes(k))) return false;
  return Array.isArray(value.extent) && value.extent.length===2 && value.extent.every(expression);
}

export function scatterValue(doc:unknown,info:ScatterInfo,key:string) {
  if (key==='project_input_to_floor' || info.layout==='legacy') return readField(doc,info.root,key);
  return readField(doc,info.root,'distribution',key);
}
export function scatterEditable(doc:unknown,info:ScatterInfo,key:string) {
  if (!info.supported || info.layout==='mixed' || !scatterActions.some(k=>k===key)) return false;
  if (key==='upgrade') return info.upgrade;
  if (key==='initialize') return info.layout==='absent';
  if (info.layout==='absent' || key==='project_input_to_floor' && info.root===ruleRoot) return false;
  return editableValue(key,scatterValue(doc,info,key));
}
const jsonValue=(text:string)=>{
  if (!text || text.length>4096) throw failure('native.scatterField');
  const value=documentJson('features/scatter.json','{"v":'+text+'}');
  if (Object.keys(value).length!==1 || !Object.hasOwn(value,'v')) throw failure('native.scatterField');
  const safe=(v:unknown):boolean=>obj(v) || Array.isArray(v)?Object.values(v).every(safe):
    typeof v!=='number' || isFiniteNumber(v) && (!Number.isInteger(v) || Number.isSafeInteger(v));
  if (!safe(value.v)) throw failure('native.scatterField');
  return value.v;
};

export function editScatter(raw:string,target:TargetLike,edit:ScatterEdit) {
  const source=raw.replace(/^\uFEFF/,''),prefix=raw.slice(0,raw.length-source.length);
  const doc=documentJson('features/scatter.json',source);
  const info=scatterInfo(doc,target),key=edit.action;
  if (!info || !info.supported || info.layout==='mixed' || !scatterActions.includes(key)) throw failure('native.scatterBlocked');
  if (!scatterEditable(doc,info,key)) throw failure(key==='upgrade'?'native.scatterBlocked':'native.scatterOpaque');
  const at=[info.root,...info.layout==='nested'?['distribution']:[]];
  let result:string;
  if (key==='upgrade' || key==='initialize') {
    if (edit.valueJson!==undefined || edit.clear!==undefined) throw failure('native.scatterField');
    result=key==='upgrade'?upgrade(source,info):
      patch(source,[info.root,'distribution'],{iterations:1,x:0,y:0,z:0},'feature_rules/rule.json');
  } else {
    if ((edit.valueJson!==undefined)===(edit.clear===true) ||
        edit.clear===true && !['scatter_chance','coordinate_eval_order','project_input_to_floor'].includes(key))
      throw failure('native.scatterField');
    const value=edit.clear?undefined:jsonValue(edit.valueJson!);
    if (value!==undefined && (!editableValue(key,value) || key==='project_input_to_floor' && typeof value!=='boolean'))
      throw failure('native.scatterField');
    const path=key==='project_input_to_floor'?[info.root,key]:[...at,key];
    const node=findNodeAtLocation(parseTree(source)!,path);
    if (value===undefined || !node) result=patch(source,path,value,'features/scatter.json');
    else {
      // This operation can change a static offset to a range or an expression.
      // Leave the generic JSON patcher's type guard intact.
      const text=JSON.stringify(value);
      result=source.slice(0,node.offset)+text+source.slice(node.offset+node.length);
    }
  }
  if (source===result) throw failure('native.scatterUnchanged');
  const next=documentJson('features/scatter.json',result);
  const state=scatterInfo(next,target);
  if (!state?.supported || !state.clean || key==='upgrade' && state.layout!=='nested') throw failure('native.scatterField');
  return prefix+result;
}
