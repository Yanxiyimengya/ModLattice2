import {sampleFolders} from '../compatibility/sampleFolders';
import {digest,projectFile,readBytes} from '../../../files';
import {failure} from '../../../i18n';
import {pngSize,validDimensions} from '../../../texture';
import {context,release,requireAllowed,type TargetLike} from '../compatibility/target';
import {overrideDecision,stockItem,stockPath,type StockItem} from './overrides';
import {createContent,type CreateInput} from '../bedrock';

function checked(spec:StockItem,text:string) {
  if (typeof text!=='string' || text.length>524288 || digest(Buffer.from(text.replace(/^\uFEFF/,'')))!==spec.sha256)
    throw failure('native.overrideMismatch',{id:spec.name});
  return text;
}

// Local reference art never becomes an imported asset or an atlas entry.
export async function stockPreview(target:TargetLike,id:string) {
  const ref=stockItem(target,id)?.preview;
  if (!ref) return;
  const tag=release(context(target).version)!.sample;
  for (const root of sampleFolders(tag)) {
    try {
      const data=await readBytes(await projectFile(root,'resource_pack/'+ref.file),1024*1024);
      if (digest(data)!==ref.sha256) continue;
      const dimensions=pngSize(data);
      if (!validDimensions(dimensions)) continue;
      return {tag,file:ref.file,declared:ref.declared,key:ref.key,dimensions,hash:ref.sha256,
        content:'data:image/png;base64,'+data.toString('base64')};
    } catch { /* No local copy or not a PNG for this release. */ }
  }
}

// The identifier is resolved in the pinned release table before any file
// access. No model-provided path, network fallback or arbitrary folder scan.
export async function loadOverride(input:CreateInput,target:TargetLike) {
  if (input.kind!=='item' || input.overrideItem!==true) throw failure('errors.contentType');
  requireAllowed(overrideDecision(target,input.id));
  const spec=stockItem(target,input.id)!,tag=release(context(target).version)!.sample;
  const file=stockPath(spec);
  if (input.source!==undefined) return createContent({...input,source:checked(spec,input.source)},target);
  for (const root of sampleFolders(tag)) {
    try {
      const data=await readBytes(await projectFile(root,'behavior_pack/'+file),524288);
      const source=checked(spec,new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data));
      return createContent({...input,source},target);
    } catch { /* A local folder may be checked out at a different tag. */ }
  }
  throw failure('native.overrideLocal',{tag,file});
}
