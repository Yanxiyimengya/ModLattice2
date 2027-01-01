import {dedicatedComponents} from '../componentContract';
import {components,unavailable,describe,type Rule,type Subject} from '../components';
import {componentDecision,ruleFor} from '../compatibility/bedrock';
import {context,type TargetLike} from '../compatibility/target';
import {locale,t} from '../../../i18n';
import {inventory,title,short,matches,tokens,message,glossary,words} from './native';
import {blockTemplate} from './templates';
import {properties} from './properties';
import {entityMode,contextual} from './entityForms';
import {getComponentDescription} from '../language/mct/minecraft/ComponentDescriptions';

function category(name:string):Rule['group']{
  if(/trade|barter/.test(name))return 'components.discovery.trading';
  if(/tame|owner|sit|trust|leash|tempt|breed/.test(name))return 'components.discovery.companions';
  if(/sensor|^on_|timer/.test(name))return 'components.discovery.sensor';
  if(/attack|hurt|damage|target|combat/.test(name))return 'components.combat';
  if(/behavior|^memory/.test(name))return 'mob.behavior';
  if(/^(is_|can_|cannot_|uses_)/.test(name))return 'components.discovery.state';
  if(/health|family|variant|scale|nameable|strength|level|experience/.test(name))return 'components.stats';
  if(/equipment|inventory|item|loot/.test(name))return 'components.inventory';
  if(/movement|navigation|jump|push|collision|physics|climb|gravity|speed|friction/.test(name))return 'components.physics';
  return 'components.advanced';
}
export const separate=(kind:Subject,key:string)=>dedicatedComponents[kind].includes('minecraft:'+short(key));
function extra(kind:Subject,name:string):Rule {
  const key='minecraft:'+name,group=kind==='entity'?category(name):'components.advanced';
  const labelKey=kind==='entity'&&message('mob.'+name,'zh-CN')?('mob.'+name) as Rule['labelKey']:group;
  return {key,kind,group,labelKey,fields:[],aliases:tokens(kind,key),
    get label(){return title(kind,key)},
    get help(){
      return glossary[name]?.[locale()==='zh-CN'?1:2]??message('mob.help.'+name,locale())??
        getComponentDescription(key)??key;
    },
    since:ruleFor(kind+'.'+name)?.format??''};
}
const byKind=new Map<Subject,Rule[]>();
export function pickerRules(kind:Subject){
  if(!byKind.has(kind)){
    const rules=kind==='entity'?[]:components.filter(r=>r.kind===kind);
    const known=new Set(rules.map(r=>r.key));
    for(const name of Object.keys(inventory[kind]))if(!known.has('minecraft:'+name))rules.push(extra(kind,name));
    byKind.set(kind,rules);
  }
  return byKind.get(kind)!;
}
export function blockedReason(rule:Rule,target:TargetLike,format:string){
  const {kind,key}=rule;
  if(kind!=='entity'&&components.includes(rule))return unavailable(rule,target,format);
  const decision=componentDecision(target,format,kind,key);
  if(decision.status==='deprecated')return words('legacy');
  if(!decision.allowed&&decision.status!=='unknown')return unavailable(rule,target,format);
  if(separate(kind,key))return words('separate');
  if(kind==='block'){
    const ctx=context(target,format);
    if(blockTemplate(ctx,key)!==undefined)return '';
    if(properties(ctx,kind,key))return words('editOnly');
  }
  if(kind!=='entity')return words('sourceOnly');
  const mode=entityMode(context(target,format),key);
  if(mode==='restricted')return words(contextual.includes(short(key))?'providerOnly':'restricted');
  if(mode==='unavailable')return words('noEvidence');
  if(mode==='editOnly')return words('editOnly');
  if(mode==='source')return words('sourceOnly');
  return '';
}
export function ruleMatches(rule:Rule,query:string,...other:string[]){
  return matches(query,rule.key,rule.aliases,tokens(rule.kind,rule.key),
    ...['zh-CN','en-US'].flatMap(lang=>[message(rule.labelKey,lang as 'en-US'),message(rule.group,lang as 'en-US')]),
    rule.label,describe(rule),...other);
}
export const entityChoices=pickerRules('entity');
const entityIndex=new Map(entityChoices.map(rule=>[rule.key,rule]));
export function entityMatches(key:string,query:string){
  const row=entityIndex.get(key);
  return row?ruleMatches(row,query):matches(query,key);
}
