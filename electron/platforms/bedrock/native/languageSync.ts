import path from 'node:path';
import type {Catalog} from '../bedrock';
import {conflict,optional,type Change} from '../../../changes';
import {digest,projectFile} from '../../../files';
import {failure} from '../../../i18n';
import {languageChanges} from '../localization';
import {languageScope,texts,type LanguageAction,type LanguagePack,type LanguageReview} from '../languages';

interface History {
  action:'undoSync'|'redoSync';
  expected:string;
  changes:Change[];
  locales:string[];
}
const signature=(values:Record<string,string|null>)=>digest(Buffer.from(JSON.stringify(
  Object.entries(values).filter(([,hash])=>!!hash).sort(([a],[b])=>a<b?-1:a>b?1:0))));
const hash=(value:Buffer|null)=>value===null?null:digest(value);

// One reversible reconciliation per pack per open project. Previous contents
// stay in the main process. Only a plan created here may remove its own new,
// unchanged placeholder or catalog. A caller cannot supply paths or bytes.
export class LanguageHistory {
  private readonly states=new Map<LanguagePack,History>();
  private readonly prepared=new WeakMap<Change[],{pack:LanguagePack;next:History;removable:Set<Change>}>();
  permits(changes:Change[],row:Change) {
    return this.prepared.get(changes)?.removable.has(row)===true;
  }
  committed(changes:Change[]) {
    const result=this.prepared.get(changes);
    if (result) {
      this.states.set(result.pack,result.next);
      this.prepared.delete(changes);
    }
  }
  async plan(root:string,catalog:Catalog,pack:LanguagePack,action:LanguageAction) {
    const scope=languageScope(catalog,pack);
    if (!scope || scope.languages.error) throw failure('errors.tableWrite');
    const table=scope.languages,history=this.states.get(pack);
    const prefix=texts(scope.roots);
    const baseline=signature(table.hashes);
    const available=history?.expected===baseline?history.action:undefined;
    if (action!=='sync' && (!available || available!==action)) throw conflict();
    const changes=action==='sync'?await languageChanges(root,catalog,{pack,hashes:table.hashes,cells:[],locales:[]},true,true)
      :history!.changes;
    const reverse:Change[]=[],files:LanguageReview['files']=[];
    const removable=new Set<Change>();
    const hashes={...table.hashes};
    const stamps:unknown[]=[];
    for (const change of changes) {
      const relative=path.relative(root,change.file).split(path.sep).join('/');
      const name=relative.slice(prefix.length);
      if (!relative.startsWith(prefix) || !/^(?:languages\.json|[a-z]{2,3}_[A-Z]{2}\.lang)$/.test(name) ||
          await projectFile(root,relative,'plan')!==change.file) throw conflict();
      const prior=await optional(change.file);
      if (hash(prior)!==change.hash) throw conflict();
      if (change.data===null) {
        if (action!=='undoSync' || prior===null || name!=='languages.json' && prior.length!==0) throw conflict();
        removable.add(change);
      }
      // Synchronization never edits existing translations, not even whitespace.
      if (name!=='languages.json' && change.data!==null && (prior!==null || change.data.length)) throw conflict();
      const next=hash(change.data);
      hashes[name==='languages.json'?name:name.slice(0,-5)]=next;
      stamps.push([relative,change.hash,next]);
      files.push({path:relative,operation:change.data===null?'remove':prior===null?'create':'update'});
      reverse.push({file:change.file,hash:next,data:prior});
    }
    const locales=action==='sync'?[...new Set([...table.locales,'en_US'])]:history!.locales;
    const stamp=digest(Buffer.from(JSON.stringify([action,pack,baseline,stamps])));
    const review:LanguageReview={action,pack,stamp,files,locales,available};
    if (files.length) this.prepared.set(changes,{pack,removable,next:{
      action:action==='undoSync'?'redoSync':'undoSync',expected:signature(hashes),changes:reverse,
      locales:table.declared??[],
    }});
    return {changes,review};
  }
}
