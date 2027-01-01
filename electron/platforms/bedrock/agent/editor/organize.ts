import {folderChange,virtualDestination} from '../../assets';
import {zh} from '../../../../i18n/agent';
import {libraryEntry,organize,parentOf} from '../../folders';
import {projectPath} from '../content';
import {canonical,check,digest,object,type Dict} from '../../../../agent/node/data';
import type {EffectTool,Invocation} from '../../../../agent/core/protocol';
import {shape,str} from '../../../../agent/core/schema';
import {library,virtualFolder} from './library';
import {view,type Catalog,type Session} from './batch';

// Only the library metadata can change. A platform rename is a different
// operation, with its own reference rewrites and approval.
export function organizeTool(s:Session):EffectTool {
  const target='library';
  async function prepare(args:Dict,ctx:Invocation,catalog?:Catalog) {
    const v=await view(s,ctx,catalog);
    const index=library(v.catalog);
    const destination=virtualDestination(v.catalog,String(args.virtualFolder));
    const rows=((args.paths??[]) as string[]).map(value=>{
      const path=index?.resolve(value)??value;
      check(projectPath(path),'denied');
      const entry=v.catalog.objects.find(e=>e.path===path && libraryEntry(e));
      check(entry,'not_found');
      return entry;
    });
    const paths=rows.map(e=>e.path);
    check(new Set(paths).size===paths.length,'bad_args');
    const tree=rows.length?organize(destination.catalog,{op:'placeMany',paths,parent:destination.parent},'')
      :destination.catalog.tree;
    const changed=tree.folders.length!==v.catalog.tree.folders.length ||
      rows.some(e=>parentOf(v.catalog.tree,e)!==destination.parent);
    const change=changed?await folderChange(v.project,v.catalog,tree,true):undefined;
    const details={virtualFolder:destination.virtualFolder,folderId:destination.parent,
      treeHash:v.catalog.treeHash,nextTreeHash:change?.data?digest(change.data):v.catalog.treeHash,
      resources:paths.map(p=>index?.address(p)??{path:p}),changed};
    ctx.assertCurrent();
    return {target,details,changes:change?[change]:[],guard:async()=>{ctx.assertCurrent();}};
  }
  async function confirm(result:Dict,ctx:Invocation) {
    const {catalog}=await view(s,ctx);
    const index=library(catalog);
    const resources=(result.resources as Dict[]).map(row=>{
      const path=index?.resolve(String(row.resourceId??row.path))??String(row.path);
      return index?.address(path)??{path};
    });
    const verified=catalog.treeHash===result.nextTreeHash &&
      (!result.folderId || catalog.tree.folders.some(f=>f.id===result.folderId)) &&
      resources.every(row=>catalog.objects.some(e=>e.path===(index?.resolve(row.path)??row.path) &&
        parentOf(catalog.tree,e)===result.folderId));
    return {virtualFolder:result.virtualFolder,resources,changed:result.changed,saved:true,verified};
  }
  return {
    name:'resource_organize',version:'1',access:'batch',evidence:{verified:true},
    tags:(zh['agent.folderTags']+' '+zh['agent.moveTags']).split(' '),
    description:'Create a virtual folder (including parents) or move resources there. Omit paths for an empty folder. Keeps resource IDs, game identifiers, references and export locations unchanged.',
    input:shape({virtualFolder,paths:{type:'array',items:str(260,'Resource ID or virtual path.'),minItems:1,maxItems:32}},['virtualFolder']),
    async preview(args,ctx) {
      const {details}=await prepare(args,ctx);
      return {target,details};
    },
    async run(args,ctx) {
      const review=ctx.reviewed;
      check(review?.target===target && object(review.details) && ctx.expiresAt &&
        !s.port.receipt(ctx.identity,ctx.operation),'conflict');
      const expected=canonical(review.details);
      if (review.details.changed) await s.service.agentCommit(s.session.id,async catalog=>{
        const plan=await prepare(args,ctx,catalog);
        check(canonical(plan.details)===expected,'conflict');
        return plan;
      });
      else check(canonical((await prepare(args,ctx)).details)===expected,'conflict');
      return confirm(s.port.recordBatch(ctx,{resource:target,...review.details}),ctx);
    },
    async receipt(operation,who,_,ctx) {
      const result=s.port.receipt(who,operation);
      return result && confirm(result,ctx);
    },
  };
}
