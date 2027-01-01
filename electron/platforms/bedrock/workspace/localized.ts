import {isDeepStrictEqual} from 'node:util';
import {projectLocalization,localeTag,localizationRecord,valuesRecord,localizationFields,type LocalizedRow,type LocalizedBinding,
  type LocalizedLanguage,type ProjectSnapshot,type ProjectEdit,type LocalizationTable,type ResourceRecord,type JsonValue} from '../../../kernel';
import {digest} from '../../../hosts/node';
import {langLine} from '../localization';
import {documentJson} from '../bedrock';
import {validLocale,validTranslation,nameKey} from '../languages';
import {eggName} from '../entities/schema';
import {textOf,ensure} from '../schema';
import {read,type Document,type Member,type LangSlot,type LangFile,type NativeLocalization,type NativeLocaleBinding,type Layout} from './schema';
import type {Index} from './codec';

interface Cell {key:string;occurrence:number;value:string}
interface Lexical {parts:string[];cells:Cell[]}
export function langTokens(source:string):Lexical {
  const parts:string[]=[],cells:Cell[]=[];
  let pending=source.startsWith('\uFEFF')?'\uFEFF':'';
  const tokens=source.slice(pending.length).split(/(\r?\n)/);
  const seen=new Map<string,number>();
  for(let i=0;i<tokens.length;i+=2){
    const line=tokens[i]!,eol=tokens[i+1]??'';
    const match=line.match(langLine);
    if(!match){pending+=line+eol;continue;}
    const key=match[1]!,value=match[2]??'';
    // Unrecognized native lines stay lexical literals, never invent cells.
    if(key.length>512||/[\0\r\n]/.test(key)||value.includes('\0')){
      pending+=line+eol;continue;
    }
    const occurrence=seen.get(key)??0;seen.set(key,occurrence+1);
    const split=key.length+1;
    parts.push(pending+line.slice(0,split));
    cells.push({key,occurrence,value});
    pending=line.slice(split+value.length)+eol;
  }
  parts.push(pending);
  return {parts,cells};
}

const nativeId=(member:string,key:string,occurrence=0,subpack?:string)=>JSON.stringify([member,subpack??'',key,occurrence]);
const ownerKey=(b:LocalizedBinding)=>b.resource+'\0'+b.field;
interface Group {member:string;subpack?:string;key:string;occurrence:number;bindings:LocalizedBinding[];values:Map<string,string>;id?:string}
interface InputFile {doc:Document;tag:string;lexical:Lexical}
const gameNameKinds=new Set(Object.keys(localizationFields));

function languageMember(doc:Document,members:Member[],groups:Map<string,Group>,key:string) {
  const member=members.find(m=>m.id===doc.file.member)!;
  const resources=members.filter(m=>m.role==='resource'&&m.parent===member.parent);
  if(resources.length===1)return resources[0]!.id;
  // World or multi-pack inputs are deliberately not guessed across owners.
  const existing=resources.filter(m=>groups.has(nativeId(m.id,key)));
  if(existing.length===1)return existing[0]!.id;
  return resources.length===0?member.id:undefined;
}

/** Build the sole semantic source from native input or an approved transient
 * projection. No .lang source bytes are retained for recognized text files. */
export function decodeLocalization(docs:ReadonlyMap<string,Document>,members:Member[],
  projectId:string,base?:ProjectSnapshot,index?:Index,touched?:ReadonlySet<string>,visible?:ReadonlyMap<string,Uint8Array>) {
  // An ordinary texture, script or non-name field save must not reparse the
  // entire language library or rebuild a semantic table with tens of thousands
  // of entries. Keep the exact previously owned templates in that case.
  if(base&&index&&touched&&visible&&isDeepStrictEqual(members,index.layout.members)){
    const relevant=[...touched].some(path=>{
      if(/(?:^|\/)texts\/(?:.+\.lang|languages\.json)$/i.test(path))return true;
      const before=index.files.get(path),after=docs.get(path);
      if(!gameNameKinds.has(before?.record.kind??'')&&!gameNameKinds.has(after?.record.kind??''))return false;
      if(!before||!after||before.record.key!==after.record.key||before.file.member!==after.file.member||before.file.subpack!==after.file.subpack)return true;
      const original=visible.get(path);if(!original)return true;
      try{
        const old=documentJson(path,textOf(original));
        const fields=(data:unknown)=>[read(data,['minecraft:'+after.record.kind,'components','minecraft:display_name']),
          read(data,['minecraft:'+after.record.kind,'description','is_spawnable'])];
        return !isDeepStrictEqual(fields(old),fields(after.data));
      }catch{return true;}
    });
    if(!relevant){
      for(const doc of docs.values()){
        const file=index.files.get(doc.path)?.file;
        if(file?.codec==='lang')doc.lang=file;
      }
      return {native:index.layout.localization,edits:[] as ProjectEdit[]};
    }
  }
  // Identical approved native bytes must produce identical record identities
  // during preview and commit, including newly discovered locale shards.
  const identity=(...parts:unknown[])=>{
    const h=digest(Buffer.from(JSON.stringify([projectId,'localization-v1',...parts])));
    return h.slice(0,8)+'-'+h.slice(8,12)+'-5'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32);
  };
  const previous=base?projectLocalization(base):undefined;
  const previousNative=new Map(index?.layout.localization.bindings.map(b=>[nativeId(b.member,b.key,b.occurrence,b.subpack),b.row]));
  const previousOwners=new Map(previous?.rows.flatMap(row=>row.bindings.map(b=>[ownerKey(b),row.id] as const)));
  const groups=new Map<string,Group>();
  function group(member:string,key:string,occurrence=0,subpack?:string){
    const id=nativeId(member,key,occurrence,subpack);
    let found=groups.get(id);
    if(!found){found={member,...(subpack?{subpack}:{}),key,occurrence,values:new Map(),bindings:[]};groups.set(id,found);}
    return found;
  }
  const inputs:InputFile[]=[],tags=new Set<string>();
  for(const doc of docs.values()){
    if(doc.file.path==='texts/languages.json'&&Array.isArray(doc.data))
      for(const code of doc.data)if(typeof code==='string'&&validLocale(code))tags.add(localeTag(code)!);
    if(doc.record.kind!=='translation')continue;
    const code=doc.record.properties.locale;
    if(typeof code!=='string'||!validLocale(code))continue;
    const tag=localeTag(code)!;tags.add(tag);
    let lexical:Lexical;
    try{lexical=langTokens(textOf(doc.content));}catch{continue;}
    inputs.push({doc,tag,lexical});
    for(const cell of lexical.cells)group(doc.file.member,cell.key,cell.occurrence,doc.file.subpack).values.set(tag,cell.value);
  }

  // Bind only known display-name fields. Unknown native keys become independent
  // custom strings. A shared, exact native key intentionally has one row.
  for(const doc of docs.values()){
    const record=doc.record;
    if(!record.key||!gameNameKinds.has(record.kind))continue;
    const natural=nameKey({kind:record.kind as 'item'|'block'|'entity',id:record.key});
    const component=read(doc.data,['minecraft:'+record.kind,'components','minecraft:display_name']);
    const display=typeof component==='string'?component:read(component,['value']);
    const member=languageMember(doc,members,groups,typeof display==='string'?display:natural);
    if(!member)continue;
    const explicit=typeof display==='string'&&(groups.has(nativeId(member,display))||/^(item|tile|entity)\..+\.name$/.test(display));
    const key=explicit?display:natural;
    if(!groups.has(nativeId(member,key,1))){
      group(member,key).bindings.push({resource:record.id,field:'displayName'});
    }
    if(record.kind==='entity'&&(groups.has(nativeId(member,eggName(key)))||
        read(doc.data,['minecraft:entity','description','is_spawnable'])===true)&&!groups.has(nativeId(member,eggName(key),1))){
      group(member,eggName(key)).bindings.push({resource:record.id,field:'spawnEggName'});
    }
  }
  if(!tags.size)tags.add('en-US');

  const used=new Set<string>(),rows:LocalizedRow[]=[],bindings:NativeLocaleBinding[]=[];
  for(const g of [...groups.values()].sort((a,b)=>Number(!!b.bindings.length)-Number(!!a.bindings.length))){
    const exact=previousNative.get(nativeId(g.member,g.key,g.occurrence,g.subpack));
    const owners=[...new Set(g.bindings.map(b=>previousOwners.get(ownerKey(b))).filter((v):v is string=>!!v))];
    const candidate=exact??(owners.length===1?owners[0]:undefined);
    const id=candidate&&!used.has(candidate)?candidate:identity('row',g.bindings.length?g.bindings.map(ownerKey).sort():[g.member,g.subpack??'',g.key,g.occurrence]);
    ensure(!used.has(id),'localizationIdentity');
    g.id=id;used.add(id);
    rows.push({id,...(!g.bindings.length?{key:g.key}:{}),bindings:g.bindings});
    bindings.push({row:id,member:g.member,...(g.subpack?{subpack:g.subpack}:{}),key:g.key,occurrence:g.occurrence});
  }
  // Preserve the stable order of existing rows, append new rows in discovery order.
  const order=new Map(previous?.rows.map((r,i)=>[r.id,i]));
  rows.sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity));
  bindings.sort((a,b)=>a.member.localeCompare(b.member)||(a.subpack??'').localeCompare(b.subpack??'')||a.key.localeCompare(b.key)||a.occurrence-b.occurrence);

  const oldLanguages=new Map(previous?.languages.map(l=>[l.locale,l]));
  const languages:LocalizedLanguage[]=[];
  for(const tag of tags){
    const values:Record<string,string>=Object.create(null);
    for(const g of groups.values())if(g.values.has(tag))values[g.id!]=g.values.get(tag)!;
    languages.push({id:oldLanguages.get(tag)?.id??identity('locale',tag),locale:tag,values});
  }
  const priority=new Map(previous?.languages.map((l,i)=>[l.locale,i]));
  languages.sort((a,b)=>(priority.get(a.locale)??Infinity)-(priority.get(b.locale)??Infinity));
  const byTag=new Map(languages.map(l=>[l.locale,l.id]));
  for(const {doc,tag,lexical} of inputs){
    const slots:LangSlot[]=lexical.cells.map(c=>({row:groups.get(nativeId(doc.file.member,c.key,c.occurrence,doc.file.subpack))!.id!,
      key:c.key,occurrence:c.occurrence}));
    doc.lang={...doc.file,codec:'lang',locale:byTag.get(tag)!,parts:lexical.parts,slots};
  }
  const id=previous?.id??identity('table');
  const edits:ProjectEdit[]=[];
  for(const authored of [localizationRecord(id,rows,languages.map(l=>l.id)),...languages.map(l=>valuesRecord(id,l))]){
    const prior=base?.content.get(authored.id);
    const record:ResourceRecord=prior?{...prior,...authored,properties:{...prior.properties,...authored.properties},references:prior.references}:authored;
    // Keep optional plug-in annotations attached to the same row/field rather
    // than array offsets. The owned rows, languages and value keys are replaced
    // exactly (including removal), not deep-merged into obsolete authoring data.
    if(prior&&authored.id===id&&Array.isArray(prior.properties.rows)&&Array.isArray(authored.properties.rows)){
      const old=new Map(prior.properties.rows.flatMap(r=>r&&typeof r==='object'&&!Array.isArray(r)&&typeof r.id==='string'?[[r.id,r] as const]:[]));
      record.properties.rows=authored.properties.rows.map(r=>{
        if(!r||typeof r!=='object'||Array.isArray(r)||typeof r.id!=='string')return r;
        const prev=old.get(r.id);if(!prev)return r;
        const result={...prev,...r};
        if(!Object.hasOwn(r,'key'))delete result.key;
        if(Array.isArray(prev.bindings)&&Array.isArray(r.bindings)){
          const index=new Map(prev.bindings.flatMap(b=>b&&typeof b==='object'&&!Array.isArray(b)?[[JSON.stringify([b.resource,b.field]),b] as const]:[]));
          result.bindings=r.bindings.map(b=>b&&typeof b==='object'&&!Array.isArray(b)?{...index.get(JSON.stringify([b.resource,b.field])),...b}:b) as JsonValue[];
        }
        return result;
      });
    }
    if(!isDeepStrictEqual(prior,record))edits.push({path:'content/'+record.id+'.json',value:record});
  }
  for(const language of previous?.languages??[])if(!languages.some(l=>l.id===language.id))
    edits.push({path:'content/'+language.id+'.json',remove:true});
  const native:NativeLocalization={version:1,table:id,bindings};
  return {native,edits};
}

export function validateLocalization(snapshot:ProjectSnapshot,layout:Layout) {
  const table=projectLocalization(snapshot);
  ensure(table.id===layout.localization.table,'localizationFormat');
  const ids=new Set(table.rows.map(r=>r.id)),members=new Set(layout.members.map(m=>m.id)),seen=new Set<string>(),mapped=new Set<string>();
  for(const b of layout.localization.bindings){
    const key=nativeId(b.member,b.key,b.occurrence,b.subpack);
    ensure(ids.has(b.row)&&members.has(b.member)&&!seen.has(key),'localizationBinding');
    seen.add(key);mapped.add(b.row);
  }
  ensure(mapped.size===ids.size,'localizationBinding');
  return table;
}

export function renderLanguage(file:LangFile,table:LocalizationTable,path:string,native:NativeLocalization) {
  const lang=table.languages.find(l=>l.id===file.locale);
  ensure(lang,'localizationLocale',path);
  let output=file.parts[0]!;
  const map=new Map(native.bindings.filter(b=>b.member===file.member&&b.subpack===file.subpack).map(b=>[nativeId(b.member,b.key,b.occurrence,b.subpack),b.row]));
  for(const [i,s] of file.slots.entries()){
    ensure(s&&typeof s.key==='string'&&Number.isSafeInteger(s.occurrence)&&
      map.get(nativeId(file.member,s.key,s.occurrence,file.subpack))===s.row,'localizationBinding',path);
    const value=lang.values[s.row];
    // Some imported native values contain reserved punctuation. An exact
    // lexical round-trip check below protects those originals without changing
    // the existing write validation for newly authored cells.
    ensure(typeof value==='string'&&!/[\r\n\0]/.test(value),'localizationValue',path);
    output+=value+file.parts[i+1]!;
  }
  const verify=langTokens(output);
  ensure(isDeepStrictEqual(verify.parts,file.parts)&&verify.cells.length===file.slots.length&&
    verify.cells.every((c,i)=>c.key===file.slots[i]!.key&&c.occurrence===file.slots[i]!.occurrence&&
      c.value===lang.values[file.slots[i]!.row]),'localizationTemplate',path);
  return Buffer.from(output);
}
