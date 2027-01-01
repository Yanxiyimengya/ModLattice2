import names from './fieldLabels.json';
import {fieldDetails as details} from '../../../i18n/discovery';
import {locale,t,type Locale} from '../../../i18n';
import {human,words} from './native';
import type {Property} from './properties';

const labels:Record<string,string>=names;
export function fieldName(id:string,lang:Locale=locale()){
  if(lang==='en-US')return human(id);
  if(Object.hasOwn(labels,id))return labels[id];
  return id.split('_').map(s=>Object.hasOwn(labels,s)?labels[s]:s).join('');
}
export const stepOf=(s:Property,key:string)=>s.type==='integer'?1:
  /chance|probability|growth|speed|scale|multiplier/.test(key)?.01:.1;
const help:Record<string,string>={surface:'densitySurface',underground:'densityUnderground',breed_cooldown:'wait',
  growth:'feedRatio',offspring_pairs:'mate',breeds_with:'mating',grow_up:'growEvent',breed_items:'diet',feed_items:'dietBaby',default:'spawnWeight'};
export function fieldInfo(s:Property,key:string,required:boolean,version:string,component:string){
  const numeric=s.type==='number'||s.type==='integer';
  const unit=!numeric?'':/ticks?$/.test(key)?'unitTick':
    key==='duration'&&component.endsWith('ageable')||key==='breed_cooldown'||/(?:_seconds|_secs)$/.test(key)?'unitSecond':
    /distance|radius|width|height|^search_range(?:_xz|_y)?$|^max_dist$/.test(key)?'unitBlock':
    /angle|rotate_rider_by/.test(key)?'unitDegrees':
    /multiplier|scale$/.test(key)?'unitTimes':s.max===1&&s.min===0?'fraction':'';
  const range=[s.min!==undefined?(s.sentinel!==undefined?s.sentinel+' / ':'')+'≥ '+s.min:s.gt!==undefined?'> '+s.gt:'',
    s.max!==undefined?'≤ '+s.max:s.lt!==undefined?'< '+s.lt:''].filter(Boolean).join(' ');
  const tip=key==='duration'&&component.endsWith('ageable')?'ageTime':Object.hasOwn(help,key)?help[key]:
    s.type==='boolean'?'flagHelp':s.type==='array'?'listHelp':['item','entity','block','event','loot'].includes(s.type)?'selectHelp':'';
  const qualified=component.split('/').at(-1)?.replace(/^minecraft:/,'')+'.'+key;
  const entry=Object.hasOwn(details,qualified)?details[qualified]:Object.hasOwn(details,key)?details[key]:undefined;
  const kind=fieldName(s.type);
  const domain=s.values?.length&&s.values.length<=12?s.values.join(' / '):'';
  const guide=t('components.discovery.guide',{name:fieldName(key),type:kind.toLowerCase()});
  return [fieldName(key)+' · '+key,entry?.[locale()==='zh-CN'?0:1]??(tip?words(tip):guide),domain,words(required?'required':'optional'),unit&&words(unit),range,
    numeric?words('step')+' '+stepOf(s,key):'',words('format')+' '+version].filter(Boolean).join(' · ');
}
