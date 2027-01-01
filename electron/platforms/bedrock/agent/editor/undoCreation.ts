import type { ProjectAccess, ProjectSession } from '../ports';
import { canonical, check, digest, fail, object, type Dict } from '../../../../agent/node/data';
import type { EffectTool, Invocation } from '../../../../agent/core/protocol';
import type { DocumentList } from '../../../../agent/protocol';
import { shape } from '../../../../agent/core/schema';
import type { ProjectFiles } from './files';
import { fileIdentity, type ProjectPort } from './workspace';

type Reverse = ProjectAccess['undoAgentCreation'];
function stamp(list:DocumentList) {
  return digest(JSON.stringify([list.pending,list.documents.map(d=>[d.path,d.handle,d.revision,d.disk,d.dirty,d.locked])]));
}

// Constructed for an explicit local command only. Neither the model nor the
// argument schema can name a file, supply its hash or ask to delete other data.
export function undoCreation(op:string, thread:string, project:ProjectSession, receipts:Map<string,Dict>,
  files:ProjectFiles, port:ProjectPort, reverse:Reverse) {
  const row=receipts.get(op), proof=row?.proof;
  check(row?.created && object(proof) && proof.file && proof.thread===thread,'denied');
  const target=String(row.resource),path=String(proof.path),hash=String(row.hash),fileId=proof.file;
  const icon=object(proof.icon) ? {key:String(proof.icon.key),path:String(proof.icon.path)} : null;
  const tree=proof.tree as string|null;
  async function prepare(ctx:Invocation) {
    check(!row!.undone,'conflict');
    const disk=await port.persisted(ctx.identity,target);
    check(disk.hash===hash && disk.path===path,'conflict');
    const refs=await files.itemLinks(path,ctx);
    check(!refs.incomplete && !refs.dynamic && !refs.consumers &&
      !refs.documents.documents.some(d=>d.path.toLowerCase()===path.toLowerCase()) &&
      !Object.values(refs.documents.pending ?? {}).some(Boolean),'conflict');
    const file=await fileIdentity(project.project.path,path);
    check(file===fileId && refs.entry.hash===hash,'conflict');
    const companions=await reverse(project.id,path,hash,tree,icon).catch(()=>fail('conflict'));
    check(!companions.some(f=>refs.documents.documents.some(d=>d.path===f.path && (d.dirty || d.locked))),'conflict');
    return {target,details:{path,identifier:refs.entry.id ?? '',hash,stamp:stamp(refs.documents),changed:true,
      companions,edit:{removed:disk.text.replace(/\r/g,'␍'),inserted:''}}};
  }
  async function confirm(ctx:Invocation) {
    const state=await files.overlay(undefined,ctx);
    return {resource:target,path,removed:true,verified:!state.allowed.has(path) &&
      !state.list.documents.some(d=>d.path===path)};
  }
  const tool:EffectTool={
    access:'undoCreate',name:'item_undo_create',version:'1',input:shape(),evidence:{verified:true},
    description:'Undo one unchanged, closed and unreferenced item file created by this conversation.',
    preview:(_,ctx)=>prepare(ctx),
    async run(_,ctx) {
      const review=await prepare(ctx).catch(()=>fail('conflict'));
      check(ctx.reviewed && canonical(ctx.reviewed.details)===canonical(review.details),'conflict');
      ctx.assertCurrent();
      // Called from the serialized workspace. Only ask the renderer for
      // metadata here. Re-entering the workspace queue would deadlock.
      await reverse(project.id,path,hash,tree,icon,{files:review.details.companions,guard:async()=>{
        check(await fileIdentity(project.project.path,path)===proof.file &&
          stamp(await files.open())===review.details.stamp,'conflict');
        ctx.assertCurrent();
      }}).catch(()=>fail('conflict'));
      row.undone=ctx.operation;
      return confirm(ctx);
    },
    receipt:async(operation,_,__,ctx)=>row.undone===operation ? confirm(ctx) : undefined,
  };
  return {target,tool};
}
