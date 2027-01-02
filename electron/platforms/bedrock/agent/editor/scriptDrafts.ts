import {canonical,check,digest,object,diagnosticText,type Dict} from '../../../../agent/node/data';
import {resourceJson} from '../../bedrock';
import {usableKey} from '../../componentContract';
import {throwableSource} from '../../workspace/throwable';
import {effectSource} from '../../workspace/effects';
import {choice,shape,str} from '../../../../agent/core/schema';
import {feedbackFault} from './diagnostics';
import type {Planner} from './batch';

export const draftFields={
  preset:choice('effects','throwable'),
  useItem:str(160,'Existing usable item identifier for the throwable preset.'),
  flightEntity:str(160,'Optional effect entity identifier. Give it at least 34 ticks of lifetime.'),
  traceUse:{type:'boolean' as const,description:'Emit [MLUSE] stages for runtime_inspect during playtesting.'},
  previewId:str(64,'Reuse a preview in this task. Omit source and unchanged options.'),
  replacements:{type:'array' as const,minItems:1,maxItems:12,
    items:shape({find:str(8192,'Exact unique text in that preview.'),replace:{type:'string',minLength:0,maxLength:16384,description:'Replacement text. Empty removes the match.'}})}
};

// MCP rebuilds the tools per request. Only the session's RunWork survives.
// Keep source, never approvals or compiled plans. Revalidate on every write.
type Snapshot={scope:string;options:Dict;source:string;revision?:number;parents:string[]};
const drafts=new WeakMap<object,Map<string,Snapshot>>();
export function scriptDrafts(owner:object,plan:Planner){
  const snapshots=drafts.get(owner)??new Map<string,Snapshot>();
  drafts.set(owner,snapshots);
  function planner(preview:boolean):Planner{
    return async(v,input)=>{
      const {previewId,source,replacements,...fields}=input;
      const scope=canonical([v.ctx.task,{...v.ctx.identity}]);
      const revision=v.catalog.platformRevision;
      let text=source,options:Dict=fields;
      let parents:string[]=[];
      if(previewId===undefined&&fields.preset!=='throwable'&&
        (fields.useItem!==undefined||fields.flightEntity!==undefined||fields.traceUse!==undefined))
        feedbackFault('bad_args','useItem, flightEntity and traceUse require preset=throwable.');
      if(previewId!==undefined){
        if(source!==undefined)feedbackFault('bad_args','Supply either previewId or source.');
        const snapshot=snapshots.get(String(previewId));
        if(!snapshot||snapshot.scope!==scope)
          feedbackFault('bad_args','preview_missing: preview expired or belongs to another session. Preview the source again.');
        if(snapshot.revision!==revision)feedbackFault('conflict','preview_stale: project changed. Refresh the preview.');
        for(const key of Object.keys(fields))if(fields[key]!==snapshot.options[key])
          feedbackFault('bad_args','preview_mismatch: '+key+' differs. Omit unchanged fields or start a new preview.');
        options=snapshot.options;
        parents=[...snapshot.parents,String(previewId)].slice(-16);
        text=snapshot.source;
        if(Array.isArray(replacements)){
          const edits=replacements.map(change=>{
            check(object(change)&&typeof change.find==='string'&&change.find.length>0&&typeof change.replace==='string','bad_args');
            const at=snapshot.source.indexOf(change.find);
            if(at<0||snapshot.source.indexOf(change.find,at+1)>=0)
              feedbackFault('bad_args','Each find must match exactly once in the original preview. Include more surrounding text.');
            return {at,end:at+change.find.length,value:change.replace};
          }).sort((a,b)=>b.at-a.at);
          let start=text.length;
          for(const edit of edits){
            if(edit.end>start)feedbackFault('bad_args','Preview replacements must not overlap.');
            text=text.slice(0,edit.at)+edit.value+text.slice(edit.end);
            start=edit.at;
          }
        }
      }else if(fields.preset==='throwable'){
        if(text!==undefined||replacements!==undefined||fields.language==='ts'||!fields.useItem)
          feedbackFault('bad_args','Use {id,preset:"throwable",useItem:"namespace:item"} with an existing usable item. Omit source and language.');
        text=throwableSource(String(fields.useItem),String(fields.flightEntity??''),fields.traceUse===true);
      }else if(fields.preset==='effects'){
        if(text!==undefined||replacements!==undefined||fields.language==='ts')
          feedbackFault('bad_args','preset=effects generates editable JS. Omit source, replacements and language.');
        text=effectSource;
      }else if(replacements!==undefined||typeof text!=='string'){
        feedbackFault('bad_args','Supply id and full source, or reuse a previewId with optional exact replacements.');
      }
      check(typeof text==='string'&&text.length<=524288,'too_large');
      if(!options.id)feedbackFault('bad_args','id is required with source.');
      if(options.preset==='throwable'){
        const scope=v.creation.resolve(options.platform,'script',!!v.catalog.platforms,true);
        const lookup=async(kind:string,id:string)=>{
          const rows=v.catalog.objects.filter(e=>e.kind===kind&&e.id===id);
          if(rows.length!==1||rows[0].issue)feedbackFault('not_found','Expected one valid '+kind+' with the supplied identifier.');
          const path=rows[0].path;
          const resource=v.catalog.platforms?.find(r=>r.path===path);
          if(resource&&resource.scope!=='common'&&resource.scope!==scope)
            feedbackFault('unsupported','Use a shared '+kind+' or match its platform to the script.');
          if(kind==='entity'&&scope!=='bedrock'&&(!resource?.links?.model||!resource.links.texture))
            feedbackFault('bad_args','Bind a model and texture to flightEntity with artwork_import or artwork_bind before script creation. Omit flightEntity for particles only.');
          const file=await v.files.source(path,v.ctx,true);
          if(file.dirty)feedbackFault('conflict','Save the '+kind+' before generating a throw script.');
          return resourceJson(file.raw)['minecraft:'+kind]?.components;
        };
        const item=await lookup('item',String(options.useItem));
        if(!item?.[usableKey])feedbackFault('bad_args','Choose an item created with preset=usable. A plain item cannot guarantee air use.');
        if(options.flightEntity!==undefined){
          const entity=await lookup('entity',String(options.flightEntity));
          if(!entity?.['minecraft:type_family']?.family?.includes('modlattice_effect')||
            !(entity?.['minecraft:timer']?.time>=1.7))
            feedbackFault('bad_args','flightEntity needs an entityPreset=effect with effect.ticks >= 34. Omit it for a particle trail.');
        }
      }
      const batch=await plan(v,{...options,source:text});
      if(options.preset==='throwable')batch.summary.interaction={
        item:options.useItem!,flightEntity:options.flightEntity??null,
        trigger:'world.afterEvents.itemUse',trace:options.traceUse===true,playtested:false
      };
      if(typeof options.name==='string')batch.summary.displayName=options.name;
      if(parents.length){
        batch.summary.draftParents=parents;
        batch.summary.scriptId=options.id;
        batch.summary.language=options.language??'js';
      }
      if(typeof options.virtualFolder==='string')batch.virtualFolder=options.virtualFolder;
      if(preview||batch.summary.verified===false){
        const key=digest(canonical([scope,revision??null,options,text]));
        snapshots.delete(key);
        while(snapshots.size>=4)snapshots.delete(snapshots.keys().next().value!);
        snapshots.set(key,{scope,options,revision,source:text,parents});
        batch.summary.previewId=key;
        batch.summary.reuse='Pass only previewId to commit. Optional replacements must match once.';
        if(!preview){
          // A rejected candidate is not on disk. Let the caller patch the exact
          // revision instead of reconstructing a large, possibly elided argument.
          const diagnostics=batch.summary.diagnostics;
          const issues=object(diagnostics)&&Array.isArray(diagnostics.issues)?
            diagnostics.issues.filter(object).filter(i=>i.level!=='warning').slice(0,3):[];
          const lines=text.split(/\r?\n/);
          const offset=batch.summary.platform==='bedrock'?1:2;
          const details=issues.map(issue=>{
            const line=Number(issue.line);
            const row=lines[line-offset];
            const snippet=row&&typeof issue.path==='string'&&issue.path.endsWith('/'+options.id+'.'+(options.language??'js'))?
              diagnosticText(row.trim().slice(0,100)):'';
            return ['L'+line,issue.code,String(issue.message??'').slice(0,120),snippet].filter(Boolean).join(' ');
          });
          if(details.length){
            const hint='Unsaved. Retry script_create with previewId="'+key+'" and replacements:[{find,replace}] only. ';
            feedbackFault('verification_failed',hint+details.join(' | '));
          }
        }
      }
      return batch;
    };
  }
  return {create:planner(false),preview:planner(true)};
}
