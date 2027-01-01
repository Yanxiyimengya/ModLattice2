import { read } from '../../../electron/serialization/values';
import {locale} from '../../../electron/i18n';
import {questLabels} from '../../../electron/i18n/quest';
import {parseStep} from '../../../electron/platforms/bedrock/native/quest';
import {dictionaries} from '../../../electron/i18n/resources';
const zh=questLabels(dictionaries['zh-CN']),en=questLabels(dictionaries['en-US']);
export const words=()=>locale()==='zh-CN'?zh:en;
export function sceneText(value:unknown){
  if(typeof value==='string')return value;
  const raw=read(value,'rawtext');
  return Array.isArray(raw)?raw.map((part:unknown)=>read(part,'text')??read(part,'translate')??'…').join(''):'—';
}
export function summary(line:string,npc:boolean){
  const action=parseStep(line,npc),l=words();
  if(!action)return line;
  const {guards,kind,id,count}=action;
  const parts=guards.map(g=>l[g.kind]+' '+g.id+(['item','noItem','score'].includes(g.kind)?' × '+g.count:''));
  parts.push(l[kind]+' / '+id+(/Score$|^give$|^clear$/.test(kind)?' × '+count:''));
  return parts.join(' → ');
}

// Only offer tags from recognised predicates and tag actions, never text
// fragments or scoreboard operands that happen to contain the word "add".
export function sceneTags(scenes:unknown){
  const result=new Set<string>();
  const collect=(rows:unknown)=>{
    if(!Array.isArray(rows))return;
    for(const line of rows){
      const s=typeof line==='string'&&parseStep(line,true);
      if(!s)continue;
      if(s.kind==='addTag'||s.kind==='removeTag')result.add(s.id);
      for(const g of s.guards)if(g.kind==='tag'||g.kind==='noTag')result.add(g.id);
    }
  };
  if(Array.isArray(scenes))for(const row of scenes){
    collect(row?.on_open_commands);collect(row?.on_close_commands);
    if(Array.isArray(row?.buttons))for(const b of row.buttons)collect(b?.commands);
  }
  return result;
}
