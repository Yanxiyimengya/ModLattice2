import {plugin} from '../../bedrock';
import {EditorError} from '../../../../i18n';
import {zh} from '../../../../i18n/agent';
import type {DeletionPlan} from '../../editor/plans';
import {projectPath,publicName} from '../../../../agent/content';
import {canonical,check,codeOf,digest,fail,object,type Dict} from '../../../../agent/node/data';
import type {Invocation,Tool} from '../../../../agent/core/protocol';
import {shape,str} from '../../../../agent/core/schema';
import type {DocumentList} from '../../../../agent/protocol';
import {problem,type Session} from './batch';
import {feedbackFault} from './diagnostics';
import {deleteTarget} from './domains';

const input=shape({
  paths:{type:'array',minItems:1,maxItems:32,items:str(256,'Exact project-relative library path from index_search, including extension.')},
},['paths']);
const tags=zh['agent.deleteTags'].split(' ');

function selection(args:Dict,ctx:Invocation) {
  ctx.assertCurrent();
  const paths=args.paths as string[];
  check(ctx.identity.actor==='editor' && paths.every(projectPath),'denied');
  check(new Set(paths).size===paths.length,'bad_args');
  return paths;
}

// Unrelated dirty drafts can introduce new consumers. Check the whole editor,
// but bind handles and disk fingerprints only for the affected documents.
export function libraryStamp(plan:Pick<DeletionPlan,'roots'|'selected'|'files'|'baseline'>,open:DocumentList) {
  check(!open.busy && !Object.values(open.pending ?? {}).some(Boolean) &&
    !open.documents.some(d=>d.dirty || d.saving || d.external),'conflict');
  const resources=plan.selected.map(entry=>{
    const side=plugin(entry.kind).pack;
    const root=side && plan.roots[side];
    check(side && root!==undefined && entry.path.startsWith(root),'denied');
    const resource=side.toUpperCase()+'/'+entry.path.slice(root.length);
    check(deleteTarget(resource),'denied');
    return resource;
  });
  const removed:string[]=[],updated:string[]=[];
  const hashes=new Map<string,string|null>();
  for (const {path,hash,nextHash} of plan.files) {
    // Sources and editor metadata can only be companions of a library change.
    check(projectPath(path) || /^(?:Sources|lattice)\/[^/]+$/.test(path) && path.split('/').every(publicName),'denied');
    hashes.set(path.toLowerCase(),hash);
    (nextHash===null ? removed : updated).push(path);
  }
  const states=[];
  for (const doc of open.documents) {
    const key=doc.path.toLowerCase();
    if (!hashes.has(key)) continue;
    check(doc.disk===hashes.get(key),'conflict');
    states.push([doc.path,doc.handle,doc.revision,doc.disk]);
  }
  if (open.inspected) {
    const key=open.inspected.path.toLowerCase();
    if (hashes.has(key)) check(hashes.get(key)===open.inspected.hash,'conflict');
  }
  const baseline=digest(JSON.stringify([plan.baseline,states]));
  return {resources,removed,updated,baseline};
}
function describe(plan:DeletionPlan,open:DocumentList) {
  const {resources,removed,updated,baseline}=libraryStamp(plan,open);
  // A cascade can cross pack boundaries even when every selected file
  // belongs to one pack. Include all affected packs in the grant check.
  const packs=['BP','RP'].filter(side=>{
    const root=side==='BP'?plan.roots.bp:plan.roots.rp;
    return root!==undefined&&plan.files.some(f=>f.path.startsWith(root)&&! /^(Sources|lattice)\//.test(f.path));
  });
  return {target:resources[0],details:{resources,removed,updated,baseline,packs,
    manualMappings:plan.manualMappings,dynamicCount:plan.dynamicCount}};
}

export function deletionTools(s:Session):Tool[] {
  const id=s.session.id;
  async function preview(args:Dict,ctx:Invocation) {
    const paths=selection(args,ctx);
    try {
      const {plan}=await s.service.agentDeletion(id,paths);
      const open=await s.files.open();
      ctx.assertCurrent();
      return describe(plan,open);
    } catch (error) {
      if (!(error instanceof EditorError)) throw error;
      if (error.detail.key==='errors.gone') fail('not_found');
      if (error.detail.key==='errors.conflict') fail('conflict');
      feedbackFault('invalid_resource',problem(error));
    }
  }
  async function confirm(result:Dict,ctx:Invocation,cleanup?:Promise<DocumentList>):Promise<Dict> {
    try {
      check(result.deleted===true && Array.isArray(result.removed) && ctx.reviewed?.target===result.resource,'verification_failed');
      const paths=(result.removed as string[]).filter(projectPath);
      const gone=new Set(paths);
      s.port.trackDeleted(gone);
      const open=await (cleanup ?? s.files.open());
      const latest=await s.service.agentIndex(id);
      ctx.assertCurrent();
      return {...result,verified:result.verified===true && !latest.entries.some(e=>gone.has(e.path)) &&
        !open.documents.some(d=>gone.has(d.path))};
    } catch (error) {
      ctx.assertCurrent();
      return {...result,verified:false,issue:codeOf(error)};
    }
  }
  return [
    {name:'resource_delete_preview',access:'read',version:'1',tags,input,
      description:'Check a proposed library deletion without writing. Lists files that would be removed or updated and shows the complete cascade including shared document edits. Same arguments as resource_delete.',
      async run(args,ctx) {
        const {details}=await preview(args,ctx);
        return {...details,preview:true};
      }},
    {name:'resource_delete',access:'delete',version:'1',tags,input,evidence:{deleted:true,verified:true},
      description:'Delete explicitly requested resources together with dependent resources. Preview first. The editor repairs affected manifests and mappings, and releases unshared generated resources and import sources. Unsaved or changed files require review.',
      preview,
      async run(args,ctx) {
        const paths=selection(args,ctx);
        const review=ctx.reviewed;
        check(review && object(review.details) && ctx.expiresAt && !s.port.receipt(ctx.identity,ctx.operation),'conflict');
        const {plan,verified}=await s.service.agentDeletion(id,paths,async plan=>{
          // Already in the workspace FIFO. Only request renderer metadata here.
          const next=describe(plan,await s.files.open());
          check(review.target===next.target && canonical(review.details)===canonical(next.details),'conflict');
          ctx.assertCurrent();
        }).catch(error=>{
          if (error instanceof EditorError && error.detail.key!=='errors.rollback') fail('conflict');
          throw error;
        });
        const removed=plan.files.filter(f=>f.nextHash===null && projectPath(f.path)).map(f=>f.path);
        const cleanup=s.afterDeletion(removed);
        const {baseline,...summary}=review.details;
        try {
          const result=s.port.recordBatch(ctx,{...summary,resource:review.target,path:paths[0],
            changed:true,saved:true,deleted:true,verified:verified===true});
          return confirm(result,ctx,cleanup);
        } catch (error) {
          await cleanup.catch(()=>{});
          throw error;
        }
      },
      async receipt(operation,who,_,ctx) {
        const result=s.port.receipt(who,operation);
        return result && confirm(result,ctx);
      }}
  ];
}
