import {zh} from '../../../../i18n/agent';
import {canonical,check,digest,fail,object,type Dict} from '../../../../agent/node/data';
import type {Invocation,Tool} from '../../../../agent/core/protocol';
import {choice,shape,str} from '../../../../agent/core/schema';
import {view,type Session} from './batch';
import {fileIdentity} from './workspace';

export function atlasTools(s:Session):Tool[] {
  const input=shape({type:choice('terrain','icon'),path:str(256,'Indexed texture resourceId or virtual path.')});
  const tags=zh['agent.tags.images'].split(' ');
  async function prepare(args:Dict,ctx:Invocation) {
    const {catalog,open,files,project}=await view(s,ctx);
    const rp=catalog.roots.rp;
    const type=args.type;
    check(rp!==undefined && (type==='terrain'||type==='icon'),'bad_args');
    const {entry}=await files.texture(String(args.path),catalog);
    check(!entry.issue && entry.path.startsWith(rp+'textures/'),'wrong_resource');
    const hash=type==='terrain'?catalog.terrainHash ?? null:catalog.atlasHash;
    const {binding,files:changes}=await s.service.itemResources.atlas(s.session.id,entry.path,type,hash);
    const {atlas,key}=binding;
    const identity=await fileIdentity(project.path,entry.path);
    const stamps=(list:typeof open)=>{
      const doc=list.documents.find(d=>d.path.toLowerCase()===atlas.toLowerCase());
      check(!list.pending?.settings && !list.pending?.inspector &&
        (!doc || !doc.locked && !doc.dirty && doc.disk===hash),'conflict');
      return digest(JSON.stringify([doc?.handle,doc?.revision,identity]));
    };
    const baseline=stamps(open);
    const target='RP/'+atlas.slice(rp.length);
    const details={resource:target,path:atlas,type,key,baseline,binding,changed:binding.pending,companions:changes};
    return {details,target,apply:()=>s.service.itemResources.atlas(s.session.id,entry.path,type,hash,{
      binding,files:changes,guard:async()=>{
        check(await fileIdentity(project.path,entry.path)===identity && stamps(await files.open())===baseline,'conflict');
        ctx.assertCurrent();
      }
    })};
  }
  async function confirm(result:Dict,ctx:Invocation) {
    const {catalog}=await view(s,ctx);
    const map=result.type==='icon'?catalog.icons:catalog.terrain;
    const {binding}=result;
    const verified=object(binding) && map?.[String(result.key)]===binding.path;
    return {...result,verified};
  }
  return [
    {name:'texture_preview',version:'1',access:'read',tags,input,
      description:'Resolve the native terrain or item atlas key for a PNG or TGA. changed=false means reuse key without registration.',
      async run(args,ctx) {return (await prepare(args,ctx)).details;}},
    {name:'texture_register',version:'1',access:'batch',tags,input,evidence:{verified:true},
      description:'Register an indexed PNG or TGA in the native block terrain atlas or item atlas. Use the returned key for material_instances.texture. No pixel changes.',
      async preview(args,ctx) {
        const {target,details}=await prepare(args,ctx);
        check(details.changed,'not_ready');
        return {target,details};
      },
      async run(args,ctx) {
        const {target,details,apply}=await prepare(args,ctx).catch(()=>fail('conflict'));
        check(details.changed && ctx.reviewed?.target===target && !s.port.receipt(ctx.identity,ctx.operation) &&
          canonical(ctx.reviewed.details)===canonical(details),'conflict');
        ctx.assertCurrent();
        await apply();
        return confirm(s.port.recordBatch(ctx,{...details,saved:true}),ctx);
      },
      async receipt(operation,who,_,ctx) {
        const result=s.port.receipt(who,operation);
        return result && confirm(result,ctx);
      }}
  ];
}
