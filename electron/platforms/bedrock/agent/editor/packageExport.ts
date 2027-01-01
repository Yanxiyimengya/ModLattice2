import {join} from 'node:path';
import {canonical} from '../../../../agent/core/data';
import type {EffectTool,Invocation} from '../../../../agent/core/protocol';
import {display,type Locale} from '../../../../i18n';
import {exportParent,publishItems} from '../../../../hosts/application/publish';
import {feedbackFault} from './diagnostics';
import type {Session} from './batch';
import {check,type Dict} from '../../../../agent/node/data';
import {choice,shape,str} from '../../../../agent/core/schema';
import {versions} from '../../compatibility/target';
import {authoringDefaults,isItemTarget,itemTargets,loaders} from '../../../../application/itemTargets';
import {packageOutputs,type PackageOutput,type PackageRequest} from '../../compatibility/report';
import {validUUID} from '../../native/manifest';

const validationTargets=[...versions,'bedrock',...loaders];
export const packageInput=(compare=false)=>shape({
  target:choice(...(compare?validationTargets:versions)),output:choice(...packageOutputs),
  packId:str(36,'World only. Use the UUID from workspace_status.worldPacks with behavior or resource to extract that pack, or addon to extract a uniquely linked BP/RP pair.'),
  ...(compare?{targets:{type:'array' as const,items:choice(...validationTargets),minItems:1,maxItems:versions.length}}:{}),
},[]);

export function packageRequest(args:Dict,world?:boolean):PackageRequest {
  const output=(args.output??'auto') as PackageOutput;
  if (args.packId===undefined) return output;
  check(world && validUUID(args.packId) && (output==='behavior'||output==='resource'||output==='addon'),'bad_args');
  return {output,packId:args.packId.toLowerCase()};
}

export function exportTool(s:Session,locale:Locale):EffectTool {
  const target='artifacts';
  // Approval and commit share one build. Keep at most one candidate per tool,
  // and always recheck the session, output path and source snapshot at publish.
  let pending:{key:string;batch:Awaited<ReturnType<typeof s.service.prepareItems>>}|undefined;
  async function plan(args:Dict,ctx:Invocation){
    check(args.target===undefined||args.targets===undefined,'bad_args');
    const names=Array.isArray(args.targets)?args.targets.map(String):args.target?[String(args.target)]:
      authoringDefaults(s.port.creation.defaultScope).defaultTargets;
    check(names.every(isItemTarget)&&new Set(names).size===names.length,'bad_args');
    const open=await s.files.open();
    check(!open.busy&&!open.documents.some(d=>d.dirty||d.external||d.saving)&&!Object.values(open.pending??{}).some(Boolean),'not_ready');
    const directory=await exportParent(String(args.directory??'')).catch(()=>feedbackFault('bad_args','directory must exist under the export root (ML_EXPORT_DIR or temporary directory).'));
    const key=canonical([ctx.operation,directory,names]);
    const batch=pending?.key===key?pending.batch:await s.service.prepareItems(s.session.id,s.session.project.version,names);
    ctx.assertCurrent();
    if(batch.issues.length)feedbackFault('verification_failed',batch.issues.map(i=>display(i,locale)).join(' | '));
    check(batch.artifacts.length===names.length,'verification_failed');
    return {key,batch,details:{directory,files:batch.artifacts}};
  }
  return {
    name:'project_export',access:'export',version:'2',tags:['export','导出','jar','mcaddon'],
    description:'On explicit request, export saved targets to a new folder under ML_EXPORT_DIR or temp. Returns paths and hashes.',
    input:shape({target:choice(...itemTargets),targets:{type:'array',items:choice(...itemTargets),minItems:1,maxItems:4},directory:str(512)},[]),
    async preview(args,ctx){
      const {key,batch,details}=await plan(args,ctx);
      pending={key,batch};
      return {target,details};
    },
    async run(args,ctx){
      check(ctx.reviewed?.target===target&&!s.port.receipt(ctx.identity,ctx.operation),'conflict');
      const {batch,details}=await plan(args,ctx);
      pending=undefined;
      check(canonical(details)===canonical(ctx.reviewed.details),'conflict');
      const {folder}=await publishItems(batch,details.directory,()=>ctx.assertCurrent());
      return s.port.recordBatch(ctx,{resource:target,folder,verified:true,
        files:details.files.map(f=>({...f,path:join(folder,f.name)}))});
    },
    async receipt(operation,who){return s.port.receipt(who,operation);}
  };
}
