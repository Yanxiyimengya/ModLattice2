import {canonical,check,digest,object,diagnosticText,type Dict} from '../../../../agent/node/data';
import {effectSource} from '../../workspace/effects';
import {choice,shape,str} from '../../../../agent/core/schema';
import {feedbackFault} from './diagnostics';
import type {Planner} from './batch';

export const draftFields={
  preset:choice('effects'),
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
      }else if(fields.preset==='effects'){
        if(text!==undefined||replacements!==undefined||fields.language==='ts')
          feedbackFault('bad_args','preset=effects generates editable JS. Omit source, replacements and language.');
        text=effectSource;
      }else if(replacements!==undefined||typeof text!=='string'){
        feedbackFault('bad_args','Supply id and full source, or reuse a previewId with optional exact replacements.');
      }
      check(typeof text==='string'&&text.length<=524288,'too_large');
      if(!options.id)feedbackFault('bad_args','id is required with source.');
      const batch=await plan(v,{...options,source:text});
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
