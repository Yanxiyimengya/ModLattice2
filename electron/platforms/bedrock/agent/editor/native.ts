import {choice,shape,str,int} from '../../../../agent/core/schema';
import {zh} from '../../../../i18n/agent';
import type { AgentPorts } from '../ports';
import {display,msg,type Locale} from '../../../../i18n';
import {comparePackages} from '../../compatibility/comparison';
import {projectPath} from '../../../../agent/content';
import {exportTool,packageInput,packageRequest} from './packageExport';
import {packageImportTools} from './packageImport';
import {check,clean,safeResult,type Dict} from '../../../../agent/core/data';
import type {Tool} from '../../../../agent/core/protocol';

import {authoringTools} from './authoring';
import {problem,type Session} from './batch';
import {documentTools} from './documents';
import {deletionTools} from './deletion';
import {moveTools} from './move';
import {organizeTool} from './organize';
import {artworkTools} from './artwork';
import {particleTools} from './particles';
import {atlasTools} from './atlas';
import {uiPreviewTool} from './uiPreview';
import {scriptTools} from './scripts';
import {molangTools} from './molang';
import {commandTool} from '../local';
import {library} from './library';
import {authoringDefaults,isItemTarget,targetReport} from '../../../../application/itemTargets';
import {feedbackFault} from './diagnostics';

export function nativeTools(s:Session,host:AgentPorts,locale:Locale,localRoot?:string):Tool[] {
  const tools:Tool[]=[{
    name:'runtime_inspect',version:'1',access:'read',tags:['debug','trace','logs','profile','性能','运行日志','显隐'],
    input:shape({run:str(80),cursor:int(0,2147483647),limit:int(1,24),instance:str(64),
      kind:choice('effect','damage','script','profile','runtime','interaction'),level:choice('error','warning','info','verbose')},[]),
    description:'Read captured runtime diagnostics, [MLUSE] interaction stages, effect stages or script timing (microseconds per tick). Counts cover the retained window. Filter by run, cursor or instance. No game launch.',
    async run(args,ctx){ctx.assertCurrent();return s.service.inspectRuntime(s.session.id,args);}
  },{
    name:'project_validate',version:'7',access:'read',input:packageInput(true),
    tags:zh['agent.buildTags'].split(' '),
    description:'Validate the saved project on all default targets. Narrow with target or targets. Explicit package options select Bedrock. No deployment.',
    async run(args,ctx):Promise<Dict> {
      const {project,id}=s.session;
      const target=String(args.target??project.version);
      const open=await s.files.open();
      ctx.assertCurrent();
      const dirty=open.documents.filter(d=>d.dirty || d.external || d.saving).length;
      const defaults=authoringDefaults(s.port.creation.defaultScope).defaultTargets;
      const names=Array.isArray(args.targets)?args.targets.map(String):
        args.target===undefined&&args.packId===undefined&&(!args.output||args.output==='auto')&&defaults.length>1?defaults:[target];
      if(names.some(isItemTarget)){
        if(!names.every(isItemTarget)||new Set(names).size!==names.length||args.target!==undefined&&args.targets!==undefined||
          args.packId!==undefined||args.output!==undefined&&args.output!=='auto')
          feedbackFault('bad_args','Choose distinct platform names or Bedrock versions. Use target or targets, without packId or output for platform checks.');
        const incomplete=!!open.busy||!!dirty||!!open.pending&&Object.values(open.pending).some(Boolean);
        try{
          const batch=await s.service.prepareItems(id,project.version,names);
          ctx.assertCurrent();
          const files=batch.artifacts;
          const issues=batch.issues.map(issue=>{
            const message=clean(display(issue,locale)).slice(0,440);
            if(!/(?:[a-z]:[\\/]|\\\\|file:\/|\/(?:home|users|tmp|var|etc)\/)/i.test(message))
              try{safeResult(message);return message;}catch{/* omit unsafe details */}
            return 'Target build failed';
          });
          return {scope:'disk',...targetReport(names,defaults,files),dirty,incomplete,files,issues,verification:'build',playtested:false,
            verified:!incomplete&&!issues.length&&files.length===names.length&&files.every(f=>f.bytes>0)};
        }catch(error){ctx.assertCurrent();return {scope:'disk',...targetReport(names,defaults,[]),dirty,incomplete,verified:false,issue:problem(error)};}
      }
      const output=packageRequest(args,s.roots.world);
      const base={target,...typeof output==='string'?{output}:output,scope:'disk',dirty,
        incomplete:!!open.busy || !!dirty || !!open.pending && Object.values(open.pending).some(Boolean)};
      try {
        if (args.targets!==undefined) {
          check(args.target===undefined && Array.isArray(args.targets),'bad_args');
          const rows=await comparePackages(s.service.checkPackage,id,args.targets as string[],output,()=>ctx.assertCurrent());
          const comparisons=rows.map(row=>({
            target:row.target,errors:row.errors,warnings:row.warnings,verified:row.errors===0,
            ...(row.errors?{first:row.issues[0]?.code??'file'}:{extension:row.extension,bytes:row.bytes,hash:row.hash}),
          }));
          const verified=comparisons.every(row=>row.verified);
          return {...base,verified,comparisons};
        }
        const {extension,bytes,hash,errors,warnings,issues,contents}=await s.service.checkPackage(id,target,true,output);
        ctx.assertCurrent();
        check(errors || bytes,'verification_failed');
        const details:Dict[]=[];
        for (const issue of issues) {
          if (!projectPath(issue.path)) continue;
          const pointer=issue.field.map(k=>'/'+String(k).replaceAll('~','~0').replaceAll('/','~1')).join('');
          const summary={path:issue.path,pointer:clean(pointer).slice(0,200),code:issue.code,level:issue.level??'warning',
            message:clean(display(issue.message,locale)).slice(0,260),...(issue.line?{line:issue.line}:{})};
          if (/(?:[a-z]:[\\/]|\\\\|file:\/|\/(?:home|users|tmp|var|etc)\/)/i.test(summary.message+summary.pointer)) continue;
          try {safeResult(summary);details.push(summary);} catch {continue;}
          if (details.length===12) break;
        }
        const diagnostics={errors,warnings,issues:details,truncated:details.length<errors+warnings};
        if (errors) return {...base,verified:false,issue:display(msg('native.checkBlocked',{count:errors}),locale),diagnostics};
        return {...base,verified:true,extension,bytes,hash,diagnostics,contents:contents?.map(part=>({...part}))??[]};
      } catch(error) {
        ctx.assertCurrent();
        return {...base,verified:false,issue:problem(error)};
      }
    }
  }];
  tools.push(...packageImportTools(s,host,locale));
  const packs=!s.roots.world && (s.roots.bp!==undefined || s.roots.rp!==undefined);
  if (packs && s.roots.bp!==undefined) tools.push(...scriptTools(s));
  if(packs&&s.roots.bp!==undefined&&s.roots.rp!==undefined)tools.push(exportTool(s,locale));
  if(packs||localRoot)tools.push(commandTool({...s,service:{async agentIndex(id){
    const catalog=await s.service.agentIndex(id);
    const index=library(catalog);
    // Keep the caller's virtual keys in files[] and fs.readFileSync().
    return {entries:catalog.entries,resolve:(key:string)=>index?.resolve(key)??key};
  }}},tools.find(t=>t.name==='script_check'),localRoot));
  if(packs||localRoot)tools.push(...host.webTools());
  if (s.roots.world) return tools;
  if (!packs) return tools;
  if (s.roots.rp!==undefined) tools.push(...atlasTools(s),...artworkTools(s));
  if (s.roots.rp!==undefined&&host.renderParticles) tools.push(...particleTools(s,host.renderParticles));
  if (s.roots.rp!==undefined && s.renderUI && s.images) tools.push(uiPreviewTool(s));
  tools.push(organizeTool(s),...deletionTools(s),...moveTools(s));
  tools.push(...molangTools(s),...authoringTools(s),...documentTools(s));
  return tools;
}
