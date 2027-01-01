import {ProjectError,type ProjectSnapshot,type ResourceRecord} from './types';
import {uuidPattern} from './paths';

export interface LocalizedBinding {resource:string;field:string}
export interface LocalizedRow {id:string;key?:string;bindings:LocalizedBinding[]}
export interface LocalizedLanguage {id:string;locale:string;values:Readonly<Record<string,string>>}
export interface LocalizationTable {id:string;rows:readonly LocalizedRow[];languages:readonly LocalizedLanguage[]}
export const localizationTableKind='localizationTable';
export const localizationValuesKind='localizationValues';
export const localizationFields=Object.freeze({
  item:Object.freeze(['displayName']),block:Object.freeze(['displayName']),
  entity:Object.freeze(['displayName','spawnEggName']),
});
export const localeTag=(tag:string)=>{
  const match=/^([a-z]{2,3})[-_]([a-zA-Z]{2})$/.exec(tag);
  return match?match[1]+'-'+match[2]!.toUpperCase():undefined;
};
export const validTextKey=(key:unknown):key is string=>typeof key==='string'&&!!key.trim()&&key.length<=512&&!/[\0\r\n]/.test(key);
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const uuid=(x:unknown):x is string=>typeof x==='string'&&uuidPattern.test(x);
function ensure(x:unknown,code='localization-format'):asserts x {if(!x)throw new ProjectError(code);}

// Read the one platform-independent semantic table. The native adapter only
// owns rendering locations, never translation values. Older projects without
// this table are not silently converted or emptied.
export function projectLocalization(snapshot:ProjectSnapshot):LocalizationTable {
  const records=new Map([...snapshot.content,...snapshot.assets]);
  const tables=[...snapshot.content.values()].filter(r=>r.kind===localizationTableKind);
  ensure(tables.length===1);
  const table=tables[0]!,p=table.properties;
  ensure(p.version===1&&Array.isArray(p.rows)&&Array.isArray(p.languages));
  const ids=new Set<string>(),bindings=new Set<string>(),rows:LocalizedRow[]=[];
  for(const raw of p.rows){
    ensure(object(raw)&&uuid(raw.id)&&!ids.has(raw.id)&&Array.isArray(raw.bindings));
    ids.add(raw.id);
    const row:LocalizedRow={id:raw.id,bindings:[]};
    if(raw.key!==undefined){ensure(validTextKey(raw.key));row.key=raw.key;}
    for(const b of raw.bindings){
      ensure(object(b)&&uuid(b.resource)&&records.has(b.resource)&&
        typeof b.field==='string'&&/^[A-Za-z][A-Za-z0-9_.-]{0,95}$/.test(b.field));
      const target=records.get(b.resource)!;
      ensure(target.kind!==localizationTableKind&&target.kind!==localizationValuesKind,'localization-binding');
      const bound=b.resource+'\0'+b.field;
      ensure(!bindings.has(bound),'localization-binding');bindings.add(bound);
      row.bindings.push({resource:b.resource,field:b.field});
    }
    ensure(row.bindings.length>0||row.key!==undefined);
    rows.push(row);
  }
  const languages:LocalizedLanguage[]=[],tags=new Set<string>(),langIds=new Set<string>();
  for(const id of p.languages){
    ensure(uuid(id)&&!langIds.has(id));langIds.add(id);
    const record=records.get(id);
    ensure(record?.kind===localizationValuesKind&&record.properties.table===table.id);
    const locale=record.properties.locale,values=record.properties.values;
    ensure(typeof locale==='string'&&localeTag(locale)===locale&&!tags.has(locale)&&object(values));
    tags.add(locale);
    const entries:Record<string,string>=Object.create(null);
    for(const [key,value] of Object.entries(values)){
      ensure(ids.has(key)&&typeof value==='string'&&!value.includes('\0'),'localization-cell');
      entries[key]=value;
    }
    languages.push({id,locale,values:entries});
  }
  ensure(languages.length>0&&languages.length<=100);
  ensure([...records.values()].filter(r=>r.kind===localizationValuesKind).every(r=>langIds.has(r.id)));
  return {id:table.id,rows,languages};
}

export function localizationRecord(id:string,rows:readonly LocalizedRow[],languages:readonly string[]):ResourceRecord {
  return {id,kind:localizationTableKind,name:'Localization',properties:{
    version:1,rows:rows.map(row=>({id:row.id,...(row.key!==undefined?{key:row.key}:{}),
      bindings:row.bindings.map(b=>({resource:b.resource,field:b.field}))})),languages:[...languages]},references:[]};
}
export function valuesRecord(table:string,language:LocalizedLanguage):ResourceRecord {
  return {id:language.id,kind:localizationValuesKind,name:language.locale,
    properties:{table,locale:language.locale,values:{...language.values}},references:[]};
}
