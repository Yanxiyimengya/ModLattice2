import {assetRelative,listTaskAssets,readTaskAsset,oversizedTaskAsset,requireTaskAssets,type AssetRequest} from '../../../../agent/local/assets';
import type {ReferenceFolder} from '../../../../agent/local/external';
import {check,type Dict} from '../../../../agent/core/data';
import type {ReadTool} from '../../../../agent/core/protocol';
import {choice,int,shape,str} from '../../../../agent/core/schema';
import {previewReceipt,type VisualContext} from '../../../../agent/providers/image';
import {externalMaterialFormats,materialPreview} from './assetFormats';
import {zh} from '../../../../i18n/agent';

export function externalAssets(fixed:ReferenceFolder|undefined,images:string[],request?:AssetRequest,visual?:VisualContext):ReadTool {
  return {
    name:'external_assets',version:'1',access:'read',
    description:fixed?'Read PNG/TGA materials from the user-named folder (already authorized for this full-access task). list: omit directory for root, or use a relative/absolute path inside it; next as offset with snapshot. preview: exact asset path, pixels in next model request. Copy original bytes using texture_import.':
      'List or preview PNG/TGA materials only after external_assets_authorize has actually succeeded in this task. Omit directory or use "." for the root. A relative path or exact absolute path within it is accepted. Use the exact directory bound to this task.',
    tags:zh['agent.materialTags'].split(' '),
    input:shape({action:choice('list','preview'),directory:{type:'string',minLength:0,maxLength:520},offset:int(0,6000),snapshot:str(40),path:str(520)},['action']),
    normalizeInput(args){
      if(!fixed)return args;
      const key=args.action==='list'?'directory':args.action==='preview'?'path':undefined;
      if(!key||typeof args[key]!=='string')return args;
      const path=assetRelative(fixed,args[key],key==='directory');
      if(path===undefined)return args;
      const next={...args};if(path===''&&key==='directory')delete next.directory;else next[key]=path;
      return next;
    },
    async run(args,ctx){
      const allowed=args.action==='list'?['action','directory','offset','snapshot']:['action','path'];
      check(Object.keys(args).every(k=>allowed.includes(k)),'bad_args');
      const ref=requireTaskAssets(fixed,request,ctx);
      if(args.action==='list')return listTaskAssets(ref,args as {directory?:string;offset?:number;snapshot?:string},ctx,externalMaterialFormats);
      check(typeof args.path==='string','bad_args');
      const oversized=await oversizedTaskAsset(ref,args.path,ctx,externalMaterialFormats);
      if(oversized)return {folder:ref.folder,kind:'image',untrusted:true,...oversized,previewStatus:'decode_limit',
        reason:'Source exceeds native asset safety limit; no pixels read.'};
      const asset=await readTaskAsset(ref,args.path,ctx,externalMaterialFormats);
      const preview=materialPreview(asset.bytes,asset.extension);
      ctx.assertCurrent();
      return {folder:ref.folder,path:asset.path,kind:'image',untrusted:true,
        hash:asset.hash,bytes:asset.bytes.length,extension:asset.extension,importable:preview.previewStatus==='available',
        ...previewReceipt(visual,preview,asset.hash,images)} as Dict;
    }
  };
}
