import { assetPath, validStem, type AssetInput } from '../../bedrock';
import { virtualDestination } from '../../assets';
import { folderPath,parentOf } from '../../folders';
import { virtualFolder } from './library';
import { projectPath, publicName } from '../../../../agent/content';
import {assetRelative,readTaskAsset,requireTaskAssets,sameAssetPath,type AssetRequest} from '../../../../agent/local/assets';
import {externalMaterialFormats,materialPreview} from './assetFormats';
import type {ReferenceFolder} from '../../../../agent/local/external';
import { canonical, check, digest, fail, type Dict } from '../../../../agent/node/data';
import type { EffectTool, Invocation } from '../../../../agent/core/protocol';
import { choice, int, shape, str } from '../../../../agent/core/schema';
import type { InputFile } from '../contract';
import type { ProjectFiles } from './files';
import type { ProjectPort } from './workspace';

// A numbered upload or an explicitly user-bound task media source supplies
// bytes. Neither an arbitrary absolute path nor a model-generated image does.
export function textureImport(port:ProjectPort, files:ProjectFiles, uploads:InputFile[], images:string[],external?:ReferenceFolder,request?:AssetRequest):EffectTool {
  async function prepare(input:Dict,ctx:Invocation) {
    check((input.path!==undefined)!==(input.id!==undefined),'bad_args');
    let data:string,extension:string,source:string,ref:ReferenceFolder|undefined;
    if(input.path!==undefined){
      check(typeof input.path==='string','bad_args');
      ref=requireTaskAssets(external,request,ctx);
      const asset=await readTaskAsset(ref,input.path,ctx,externalMaterialFormats);
      const viewed=ctx.latest('external_assets',v=>!!v&&typeof v==='object'&&!Array.isArray(v)&&
        v.kind==='image'&&typeof v.path==='string'&&sameAssetPath(v.path,asset.path));
      if(viewed&&typeof viewed==='object'&&!Array.isArray(viewed)){
        check(viewed.hash===asset.hash,'conflict');
        check(viewed.importable!==false,'invalid_resource');
      }
      // A metadata-only receipt is not permission to import corrupt pixels.
      // Validate an unviewed original with the same bounded decoder.
      if(!viewed||typeof viewed!=='object'||Array.isArray(viewed)||viewed.importable!==true)
        check(materialPreview(asset.bytes,asset.extension).previewStatus==='available','invalid_resource');
      data=asset.bytes.toString('base64');extension=asset.extension;source=asset.path;
    }else{
      const upload=uploads[Number(input.id)-1];
      check(upload && ('imageIndex' in upload || 'nativeData' in upload && upload.kind==='tga'),'wrong_resource');
      const png='imageIndex' in upload ? images[upload.imageIndex-1] : undefined;
      check('nativeData' in upload || png?.startsWith('data:image/png;base64,'),'invalid_resource');
      data='nativeData' in upload ? upload.nativeData : upload.originalImage??png!.slice(png!.indexOf(',')+1);
      extension='nativeData' in upload ? '.tga' : '.png';source=upload.name;
    }
    const bytes=Buffer.from(data,'base64');
    const hash=digest(bytes);
    const candidate=source.split(/[\\/]/).at(-1)!.replace(/\.[^.]+$/,'').toLowerCase();
    const base=String(input.stem??(validStem(candidate) && publicName(candidate) && candidate.length<=96 && !/\.(png|tga)$/i.test(candidate)
      ? candidate : 'texture_'+hash.slice(0,12)));
    check(validStem(base) && publicName(base) && !/\.(png|tga)$/i.test(base),'bad_args');
    const state=await files.overlay(undefined,ctx);
    const {roots,imports,importsHash}=state.source;
    check(roots.rp!==undefined,'not_ready');
    const options={kind:'texture' as const,folder:String(input.folder ?? 'items')};
    const occupied=new Set([...Object.keys(imports),...state.allowed,...state.list.documents.map(d=>d.path)]
      .map(path=>path.toLowerCase()));
    let stem=base;
    for (let n=2;occupied.has((roots.rp+assetPath(options,stem,stem+extension)).toLowerCase());n++) {
      check(input.stem===undefined,'bad_args');
      stem=base.slice(0,89)+'_'+n;
    }
    const platform=port.creation.resolve(input.platform,'texture',!!state.source.platforms&&extension==='.png');
    const asset:AssetInput={name:stem+extension,stem,data,importsHash,options,creationScope:platform};
    if (typeof input.virtualFolder==='string') {
      asset.virtualFolder=virtualDestination(state.source,input.virtualFolder).virtualFolder;
      asset.treeHash=state.source.treeHash;
    }
    const native=assetPath(asset.options,stem,asset.name);
    const path=roots.rp+native;
    check(projectPath(path),'denied');
    const details={path,source,hash,bytes:bytes.length,importsHash,platform,
      ...(asset.virtualFolder!==undefined?{virtualFolder:asset.virtualFolder,treeHash:state.source.treeHash}:{}),
      ...(ref?{externalGrant:ref.grant,...(!external&&request?{externalRequest:request.grant,externalDirectory:ref.root,externalIdentity:ref.identity}:{})}:{})};
    await state.verify();
    return {target:'RP/'+native,details,asset};
  }
  async function confirm(result:Dict,ctx:Invocation) {
    const state=await files.overlay(undefined,ctx);
    const path=String(result.path);
    const rule=state.source.imports[path];
    const entry=state.entries.find(e=>e.kind==='texture' && e.path===path && !e.issue);
    const folder=entry && folderPath(state.source.tree,parentOf(state.source.tree,entry));
    const verified=rule?.kind==='texture' && rule.output===result.hash && rule.sourceHash===result.hash && !!entry &&
      (!port.creation.portable||state.source.platforms?.find(r=>r.path===path)?.scope===result.platform) &&
      (result.virtualFolder===undefined || result.virtualFolder===folder) &&
      await files.textureDigest(path,state.source)===result.hash;
    await state.verify();
    return {...result,kind:'texture',virtualFolder:folder??'',verified};
  }
  return {
    name:'texture_import',version:external||request?'2':'1',access:'import',evidence:{verified:true},
    description:(external||request?'Use one authorized external_assets path (ordinary access first requires external_assets_authorize) or one upload id. ':'Use a numbered image upload. ')+
      'Import a texture in virtualFolder without overwriting. PNG inherits defaultScope. TGA requires Bedrock. Pass resourceId as icon to item_create or item_edit.',
    input:shape({id:int(1,4),...(external||request?{path:str(520,'Source PNG/TGA inside the authorized material folder. Relative or exact absolute path.')}:{ }),virtualFolder,
      platform:port.creation.field(),
      folder:{...choice('items','blocks','entity','particle','models','environment','ui'),description:'Texture usage. Defaults to items. Use virtualFolder for organization.'},
      stem:str(96,'Unique lowercase name without extension. Omit to generate an available name.')},external||request?[]:['id']),
    normalizeInput(args){
      if(!external||typeof args.path!=='string')return args;
      const path=assetRelative(external,args.path);
      return path===undefined?args:{...args,path};
    },
    async preview(input,ctx) {
      const {target,details}=await prepare(input,ctx);
      return {target,details};
    },
    async run(input,ctx) {
      const {target,details,asset}=await prepare(input,ctx).catch(()=>fail('conflict'));
      check(ctx.reviewed?.target===target && canonical(ctx.reviewed.details)===canonical(details),'conflict');
      return confirm(await port.importTexture(ctx,target,asset,details.hash),ctx);
    },
    async receipt(operation,who,_,ctx) {
      const result=port.receipt(who,operation);
      return result && confirm(result,ctx);
    }
  };
}
