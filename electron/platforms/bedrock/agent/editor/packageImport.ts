import type { AgentPorts } from '../ports';
import {openPackage,type ArchiveChoice} from '../../archive';
import {validNamespace} from '../../bedrock';
import {versions} from '../../compatibility/target';
import {display,msg,type Locale} from '../../../../i18n';
import {projectTypes} from '../../projectTypes';
import {publicName} from '../../../../agent/content';
import {canonical,check,fail,safeResult,type Dict,type Json} from '../../../../agent/core/data';
import type {Invocation,Tool} from '../../../../agent/core/protocol';
import {choice,int,shape,str} from '../../../../agent/core/schema';
import type {Session} from './batch';

// The model sees only bounded pack metadata. Neither side of the operation
// accepts paths. Never unpack into the active project or switch editor sessions.
function brief(entry:ArchiveChoice) {
  return {...entry,members:entry.members.map((m,i)=>({...m,name:publicName(m.name)?m.name:'Member '+(i+1)}))};
}
export function packageImportTools(s:Session,host:AgentPorts,locale:Locale):Tool[] {
  const uploads=s.uploads??[];
  if (!uploads.some(f=>'nativeData' in f && f.kind==='package')) return [];
  async function read(args:Dict,ctx:Invocation) {
    ctx.assertCurrent();
    const id=Number(args.id),file=uploads[id-1];
    check(file && 'nativeData' in file && file.kind==='package','wrong_resource');
    const source={name:file.name,bytes:Buffer.from(file.nativeData,'base64')};
    const {listing}=await openPackage(source).catch(()=>fail('invalid_resource'));
    ctx.assertCurrent();
    check(args.hash===undefined || listing.hash===args.hash,'conflict');
    return {id,source,listing};
  }
  async function prepare(args:Dict,ctx:Invocation) {
    const {id,source,listing}=await read(args,ctx);
    const index=Number(args.choice??listing.defaultChoice),entry=listing.choices[index-1];
    check(entry && entry.role!=='native','wrong_resource');
    const name=String(args.name),namespace=String(args.namespace??'studio'),version=String(args.target);
    check(name===name.trim() && publicName(name) && validNamespace(namespace) && versions.includes(version),'bad_args');
    const selection={choice:index,hash:listing.hash};
    const settings={name,namespace,version,kind:'ice',platform:'bedrock',type:projectTypes[entry.role]};
    const details={id,name,namespace,version,source:source.name,hash:listing.hash,entry:brief(entry)};
    safeResult(details);
    return {source,settings,selection,details,target:'Project/'+name};
  }
  const common={id:int(1,4),hash:str(64,'Optional exact SHA-256 from package_inspect.')};
  return [{
    name:'package_inspect',version:'1',access:'read',
    description:'Inspect one numbered Bedrock archive attachment. List the import choices, pack IDs, versions, engine requirements and file counts. Follow next with offset and hash. No files are created.',
    input:shape({...common,offset:int(0,30000)},['id']),
    async run(args,ctx):Promise<Json> {
      const {id,listing,source}=await read(args,ctx);
      const offset=Number(args.offset??0);
      check(offset<=listing.choices.length,'bad_args');
      const choices=listing.choices.slice(offset,offset+6).map(brief);
      const end=offset+choices.length;
      return safeResult({id,source:source.name,hash:listing.hash,choices,count:listing.choices.length,
        defaultChoice:listing.defaultChoice??null,next:end<listing.choices.length?end:null});
    },
  },{
    name:'package_import',version:'1',access:'import',evidence:{imported:true,verified:true},
    description:'Only if asked to import an attached Bedrock archive as a NEW project. Use package_inspect first. Require one choice for ambiguous bundles. The user picks a parent folder. Never supply a path. The active project stays open. Import verifies original bytes, not game compatibility.',
    input:shape({...common,choice:int(1,30000),target:choice(...versions),name:str(96,'New project folder name without a path.'),
      namespace:str(64,'Project namespace, default studio. Does not rename imported IDs.')},['id','target','name']),
    async preview(args,ctx) {
      const {target,details}=await prepare(args,ctx);
      return {target,details};
    },
    async run(args,ctx) {
      const plan=await prepare(args,ctx).catch(()=>fail('conflict'));
      const {target,details,settings,source,selection}=plan;
      check(ctx.reviewed?.target===target && canonical(ctx.reviewed.details)===canonical(details) &&
        !s.port.receipt(ctx.identity,ctx.operation),'conflict');
      const destination=await host.chooseDirectory(
        display(msg('agent.packageFolder',{name:settings.name}),locale), display(msg('common.import'),locale));
      ctx.assertCurrent();
      if (!destination) return fail('cancelled');
      const result=await s.service.agentImport(s.session.id,destination,settings,source,selection,ctx.assertCurrent)
        .catch(()=>fail('conflict'));
      return s.port.recordBatch(ctx,{...details,resource:target,...result,imported:true});
    },
    async receipt(operation,identity) {return s.port.receipt(identity,operation);}
  }];
}
