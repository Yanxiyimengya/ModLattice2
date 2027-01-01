import {EditorError} from '../../../../i18n';
import {zh} from '../../../../i18n/agent';
import type {MovePlan} from '../../editor/plans';
import {projectPath} from '../../../../agent/content';
import {canonical,check,codeOf,fail,object,type Dict} from '../../../../agent/core/data';
import type {Invocation,Tool} from '../../../../agent/core/protocol';
import {shape,str} from '../../../../agent/core/schema';
import type {DocumentList} from '../../../../agent/protocol';
import {problem,type Session} from './batch';
import {libraryStamp} from './deletion';
import {feedbackFault} from './diagnostics';
import {batchTarget} from './domains';

const input=shape({moves:{type:'array',minItems:1,maxItems:16,items:shape({
  path:str(256,'Exact target path from index_search with layout=native. For library folders use resource_organize.'),
  destination:str(256,'Unoccupied project path in the same pack and native resource type, including extension.'),
})}});
const tags=zh['agent.moveTags'].split(' ');
function selection(args:Dict,ctx:Invocation) {
  ctx.assertCurrent();
  const moves=args.moves as MovePlan['moves'];
  check(ctx.identity.actor==='editor' && moves.every(m=>projectPath(m.path)&&projectPath(m.destination)),'denied');
  check(new Set(moves.map(m=>m.path)).size===moves.length,'bad_args');
  return moves;
}
function describe(plan:MovePlan,open:DocumentList) {
  const {resources,baseline}=libraryStamp(plan,open);
  const moves=plan.moves.map(({path,destination},i)=>{
    const from=resources[i];
    const prefix=from.startsWith('BP/')?plan.roots.bp:plan.roots.rp;
    check(prefix!==undefined && destination.startsWith(prefix),'denied');
    const to=from.slice(0,3)+destination.slice(prefix.length);
    check(batchTarget('resource_move',from)&&batchTarget('resource_move',to),'denied');
    return {from,to,path,destination};
  });
  const files=plan.files.map(f=>({path:f.path,hash:f.hash,nextHash:f.nextHash}));
  return {target:resources[0],details:{moves,files,baseline,dynamicCount:plan.dynamicCount,
    ...(plan.identifiers.length?{identifiers:plan.identifiers.map(i=>({...i}))}:{})}};
}

export function moveTools(s:Session):Tool[] {
  const id=s.session.id;
  async function preview(args:Dict,ctx:Invocation) {
    const paths=selection(args,ctx);
    try {
      const {plan}=await s.service.agentMove(id,paths);
      const open=await s.files.open();
      ctx.assertCurrent();
      return describe(plan,open);
    } catch(e) {
      if (!(e instanceof EditorError)) throw e;
      if (e.detail.key==='errors.gone') fail('not_found');
      if (e.detail.key==='errors.conflict') fail('conflict');
      feedbackFault('invalid_resource',problem(e));
    }
  }
  async function confirm(result:Dict,ctx:Invocation,cleanup?:Promise<DocumentList>):Promise<Dict> {
    try {
      check(result.moved===true && Array.isArray(result.moves) && ctx.reviewed?.target===result.resource,'verification_failed');
      const moves=result.moves as MovePlan['moves'];
      const previous=new Set(moves.map(m=>m.path));
      s.port.trackDeleted(previous);
      const open=await (cleanup??s.files.open());
      const catalog=await s.service.agentIndex(id);
      const present=new Set(catalog.objects.map(e=>e.path));
      ctx.assertCurrent();
      return {...result,verified:result.verified===true && !open.documents.some(doc=>previous.has(doc.path)) &&
        moves.every(m=>!present.has(m.path)&&present.has(m.destination))};
    } catch(e) {
      ctx.assertCurrent();
      return {...result,verified:false,issue:codeOf(e)};
    }
  }
  return [
    {name:'resource_move_preview',access:'read',version:'1',tags,input,
      description:'Preview resource_move including dependent rewrites. Does not create folders or write files.',
      async run(args,ctx) {
        const {details}=await preview(args,ctx);
        return {...details,preview:true};
      }},
    {name:'resource_move',access:'batch',version:'1',tags,input,evidence:{moved:true,verified:true},
      description:'Only for explicit Bedrock file renames or relocation. For library folders use resource_organize. Rewrites literal references. Renaming a feature or featureRule also updates its identifier. Include matching image and texture set or UI metadata together. Fixed tables, occupied destinations and unsaved edits block the move.',
      preview,
      async run(args,ctx) {
        const paths=selection(args,ctx);
        const review=ctx.reviewed;
        check(review && object(review.details) && ctx.expiresAt && !s.port.receipt(ctx.identity,ctx.operation),'conflict');
        const {verified}=await s.service.agentMove(id,paths,async plan=>{
          const next=describe(plan,await s.files.open());
          check(next.target===review.target && canonical(next.details)===canonical(review.details),'conflict');
          ctx.assertCurrent();
        }).catch(error=>{
          if (error instanceof EditorError && error.detail.key!=='errors.rollback') fail('conflict');
          throw error;
        });
        const cleanup=s.afterDeletion(paths.map(m=>m.path));
        const {baseline,...details}=review.details;
        try {
          const result=s.port.recordBatch(ctx,{...details,resource:review.target,path:paths[0].destination,
            changed:true,saved:true,moved:true,verified:verified===true});
          return confirm(result,ctx,cleanup);
        } catch(e) {
          await cleanup.catch(()=>{});
          throw e;
        }
      },
      async receipt(operation,who,_,ctx) {
        const result=s.port.receipt(who,operation);
        return result && confirm(result,ctx);
      }}
  ];
}
