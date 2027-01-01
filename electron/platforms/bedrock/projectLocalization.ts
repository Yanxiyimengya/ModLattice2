import path from 'node:path';
import {digest,projectFile} from '../../files';
import {failure} from '../../i18n';
import {conflict,type Change} from '../../changes';
import {localeTag,validTextKey,type ProjectSnapshot} from '../../kernel';
import type {ProjectLocalizationView,ProjectLocalizationUpdate,ProjectTranslationBinding,
  ProjectLanguageAction,ProjectLanguageReview} from '../../application/localization';
import type {Catalog,Entry} from './bedrock';
import {languageChanges,loadLanguages} from './localization';
import {languageSide,validLocale,validKey,validTranslation,primaryLocale,type LanguagePack} from './languages';
import {rows,type Index} from './workspace/codec';
import {LanguageHistory} from './native/languageSync';
import type {NativeLocaleBinding} from './workspace/schema';

const raw=(locale:string)=>locale.replace('-','_');
const scopeKey=(member:string,subpack?:string)=>member+'\0'+(subpack??'');
const bkey=(b:NativeLocaleBinding)=>scopeKey(b.member,b.subpack);
const fail=():never=>{throw failure('errors.tableWrite');};
function check(ok:unknown):asserts ok {if(!ok)fail();}
function setup(base:ProjectSnapshot,catalog:Catalog){
  const index=rows(base),table=index.localization;
  const members=new Map(index.layout.members.map(m=>[m.id,m]));
  const byRow=new Map<string,NativeLocaleBinding[]>();
  const nativeKeys=new Map<string,Set<string>>();
  const scopes=new Map<string,{member:string;subpack?:string}>();
  const duplicate=new Set<string>();
  for(const b of index.layout.localization.bindings){
    const key=bkey(b);
    const set=nativeKeys.get(key)??new Set<string>();
    if(set.has(b.key))duplicate.add(key+'\0'+b.key);
    set.add(b.key);nativeKeys.set(key,set);
    const list=byRow.get(b.row)??[];list.push(b);byRow.set(b.row,list);
    scopes.set(key,{member:b.member,subpack:b.subpack});
  }
  for(const {file,record} of index.files.values())if(record.kind==='translation'||
      /^texts\/(?:languages|language_names)\.json$/.test(file.path))
    scopes.set(scopeKey(file.member,file.subpack),{member:file.member,subpack:file.subpack});

  const primaryMember=index.layout.members.find(m=>m.root===catalog.roots.rp&&m.role==='resource')??
    index.layout.members.find(m=>m.root===catalog.roots.bp&&m.role==='behavior')??
    index.layout.members.find(m=>m.role==='resource')??index.layout.members.find(m=>m.role==='behavior');
  if(primaryMember&&!scopes.size)scopes.set(scopeKey(primaryMember.id),{member:primaryMember.id});
  // Only a trusted host resolves a logical table row into its exact output file.
  const entries=[...index.files.keys()].map(path=>({path,folder:false}));
  const entriesByPath=new Map(catalog.objects.map(e=>[e.path,e]));
  return {index,table,members,byRow,nativeKeys,scopes,duplicate,primaryMember,entries,entriesByPath};
}
type Scope=ReturnType<typeof setup>;
function scopePrefix(s:Scope,member:string,subpack?:string){
  const m=s.members.get(member);check(m);
  return m.root+(subpack?'subpacks/'+subpack+'/':'');
}
export function projectLocalizationView(base:ProjectSnapshot,catalog:Catalog):ProjectLocalizationView{
  const s=setup(base,catalog),locales=s.table.languages.map(l=>l.locale);
  const primary=locales.includes('en-US')?'en-US':locales[0]!;
  return {revision:base.revision,locales,primary,rows:s.table.rows.map(row=>{
    const bindings:ProjectTranslationBinding[]=row.bindings.map(b=>{
      const record=s.index.records.get(b.resource)!;
      const owner=s.index.owners.get(b.resource),entry=owner?s.entriesByPath.get(owner.path):undefined;
      const literal=entry?.literal&&b.field==='displayName'?entry.gameName??entry.label:undefined;
      return {resource:b.resource,kind:record.kind,identifier:record.key??record.id,
        name:entry?.label??record.name,field:b.field,...(literal!==undefined?{literal}:{})};
    });
    const values:Record<string,string>=Object.create(null);
    for(const lang of s.table.languages)if(Object.hasOwn(lang.values,row.id))values[lang.locale]=lang.values[row.id]!;
    const b=bindings[0],native=s.byRow.get(row.id)??[];
    const key=b?b.kind+'.'+b.identifier+'.'+b.field:row.key!;
    const locked=native.some(n=>s.duplicate.has(bkey(n)+'\0'+n.key));
    return {id:row.id,key,bindings,values,native:native.map(n=>({key:n.key,location:scopePrefix(s,n.member,n.subpack)+'texts/'})),
      ...(locked?{locked:true}:{})};
  })};
}

async function scopeCatalog(root:string,catalog:Catalog,s:Scope,member:string,subpack?:string){
  const m=s.members.get(member);check(m);
  const prefix=scopePrefix(s,member,subpack);
  const roots=m.role==='resource'?{rp:prefix}:{bp:prefix};
  const languages=await loadLanguages(root,roots,s.entries);
  const paths=new Set<string>();
  for(const row of s.table.rows){
    if(!s.byRow.get(row.id)?.some(n=>n.member===member&&n.subpack===subpack))continue;
    for(const b of row.bindings){
      const location=s.index.owners.get(b.resource);
      if(location&&b.field==='displayName')paths.add(location.path);
    }
  }
  // Catalog entries preserve literal conversion rules for the exact bound
  // item/block/entity; a native custom row cannot convert unrelated resources.
  const objects=catalog.objects.filter(e=>paths.has(e.path));
  const selected:Catalog={...catalog,roots,languages,objects,behaviorLanguages:undefined};
  return selected;
}

export async function projectLocalizationChanges(root:string,base:ProjectSnapshot,catalog:Catalog,input:ProjectLocalizationUpdate){
  check(base.revision===input.revision);
  const s=setup(base,catalog);
  const locales=[...new Set(input.locales)];
  check(locales.length>0&&locales.length<=100&&locales.length===input.locales.length&&locales.every(l=>localeTag(l)===l));
  const current=s.table.languages.map(l=>l.locale);
  const removed=current.filter(l=>!locales.includes(l));
  const added=locales.filter(l=>!current.includes(l));
  const rows=new Map(s.table.rows.map(row=>[row.id,row]));
  const newKeys=new Map<string,NativeLocaleBinding>();
  check(s.primaryMember||!input.newKeys.length&&!added.length);
  for(const {id,key} of input.newKeys){
    check(!rows.has(id)&&!newKeys.has(id)&&validTextKey(key)&&validKey(key)&&s.primaryMember);
    check(![...s.nativeKeys.values()].some(keys=>keys.has(key))&&![...newKeys.values()].some(b=>b.key===key));
    const b={row:id,member:s.primaryMember.id,key,occurrence:0};
    newKeys.set(id,b);
    s.scopes.set(bkey(b),{member:b.member});
  }
  const edits=new Map<string,{locale:string;key:string;value:string}[]>();
  const seen=new Set<string>();
  for(const {row,locale,value} of input.cells){
    check(locales.includes(locale)&&validTranslation(value)&&!seen.has(row+'\0'+locale));
    seen.add(row+'\0'+locale);
    const destinations=newKeys.has(row)?[newKeys.get(row)!]:s.byRow.get(row);
    check(destinations?.length&&destinations.every(b=>b.occurrence===0&&!s.duplicate.has(bkey(b)+'\0'+b.key)));
    for(const b of destinations){
      const key=bkey(b),cells=edits.get(key)??[];
      cells.push({key:b.key,locale:raw(locale),value});edits.set(key,cells);
    }
  }
  for(const id of newKeys.keys())check(input.cells.some(c=>c.row===id));
  if(added.length&&s.primaryMember)s.scopes.set(scopeKey(s.primaryMember.id),{member:s.primaryMember.id});
  const result:Change[]=[];
  for(const [key,scope] of s.scopes){
    if(!edits.has(key)&&!removed.length&&!(added.length&&scope.member===s.primaryMember?.id&&!scope.subpack))continue;
    const cat=await scopeCatalog(root,catalog,s,scope.member,scope.subpack);
    const table=cat.languages;
    const drop=removed.map(raw).filter(l=>table.locales.includes(l));
    const keep=table.locales.filter(l=>!drop.includes(l));
    const cells=edits.get(key)??[];
    const need=new Set(cells.map(c=>c.locale));
    if(scope.member===s.primaryMember?.id&&!scope.subpack)for(const l of added)need.add(raw(l));
    if(!keep.length&&!need.size&&drop.length)need.add(raw(locales[0]!));
    const add=[...need].filter(l=>!keep.includes(l));
    if(!cells.length&&!drop.length&&!add.length)continue;
    result.push(...await languageChanges(root,cat,{hashes:table.hashes,locales:add,removedLocales:drop,cells},true));
  }
  check(new Set(result.map(c=>c.file)).size===result.length);
  return result;
}

// Global reconciliation uses the same exact native planners but one review,
// one write transaction and one inverse. No two partial commits.
export class ProjectLanguageHistory {
  private histories=new Map<string,LanguageHistory>();
  private previous?:{keys:string[];action:'undoSync'|'redoSync'};
  private prepared=new WeakMap<Change[],{plans:{key:string;changes:Change[];history:LanguageHistory}[];next:'undoSync'|'redoSync'}>();
  async plan(root:string,base:ProjectSnapshot,catalog:Catalog,action:ProjectLanguageAction){
    const s=setup(base,catalog);
    const keys=action==='sync'?[...s.scopes.keys()]:this.previous?.action===action?this.previous.keys:undefined;
    if(!keys)throw conflict();
    const plans:{key:string;changes:Change[];history:LanguageHistory;stamp:string;files:ProjectLanguageReview['files']}[]=[];
    for(const key of keys){
      const scope=s.scopes.get(key);if(!scope)throw conflict();
      let history=this.histories.get(key);if(!history){history=new LanguageHistory();this.histories.set(key,history);}
      const cat=await scopeCatalog(root,catalog,s,scope.member,scope.subpack);
      const result=await history.plan(root,cat,languageSide(cat.roots),action);
      if(result.changes.length)plans.push({key,changes:result.changes,history,stamp:result.review.stamp,files:result.review.files});
    }
    let available:ProjectLanguageReview['available'];
    if(action==='sync'&&this.previous){
      try{
        for(const key of this.previous.keys){
          const scope=s.scopes.get(key),history=this.histories.get(key);
          if(!scope||!history)throw conflict();
          const cat=await scopeCatalog(root,catalog,s,scope.member,scope.subpack);
          await history.plan(root,cat,languageSide(cat.roots),this.previous.action);
        }
        available=this.previous.action;
      }catch{/* a newer edit invalidates the previous reconciliation */}
    }
    const changes=plans.flatMap(p=>p.changes);
    check(new Set(changes.map(c=>c.file)).size===changes.length);
    const review:ProjectLanguageReview={action,available,stamp:digest(Buffer.from(JSON.stringify([base.revision,action,plans.map(p=>[p.key,p.stamp])]))),
      files:plans.flatMap(p=>p.files),locales:s.table.languages.map(l=>l.locale)};
    if(changes.length)this.prepared.set(changes,{plans,next:action==='undoSync'?'redoSync':'undoSync'});
    return {changes,review};
  }
  committed(changes:Change[]){
    const found=this.prepared.get(changes);if(!found)return;
    for(const p of found.plans)p.history.committed(p.changes);
    this.previous={keys:found.plans.map(p=>p.key),action:found.next};this.prepared.delete(changes);
  }
}
