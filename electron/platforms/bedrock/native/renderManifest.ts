import { array, read as readField } from '../../../serialization/values';
import {patch,pretty,strictJson} from '../bedrock';
import {targetContext,versionNumber,type TargetLike} from '../compatibility/target';
import {failure,msg} from '../../../i18n';
import {classifyNative,isNative,profile} from './registry';
import {namespaced,obj} from './check';
import {uniformColor} from './renderChecks';

// Current Creator publication guidance. Earlier packs may target the historical
// rendering pipeline. Loading those packs must not silently raise their engine.
export const pbrEngine='1.21.120';
export interface RenderingInfo {
  path:string;
  hash:string;
  pbr:boolean;
  raytraced:boolean;
  available:boolean;
  needsEngine:boolean;
}
export function renderingKind(kind:unknown) {
  return isNative(kind) && (profile(kind).source==='vibrant' || kind==='textureSet');
}
export function renderingFile(relative:string) {
  return renderingKind(classifyNative(relative,'rp')) || /^textures\/.+_mers?\.(?:png|tga)$/i.test(relative);
}
export function renderingInfo(doc:unknown,input:TargetLike,path:string,hash:string):RenderingInfo {
  const target=targetContext(input);
  const caps=array(readField(doc,'capabilities'));
  const engine=readField(doc,'header','min_engine_version');
  const version=Array.isArray(engine)?engine.join('.'):engine;
  return {path,hash,pbr:caps.includes('pbr'),raytraced:caps.includes('raytraced'),
    available:target.known && versionNumber(target.version)>=versionNumber(pbrEngine),
    needsEngine:versionNumber(version)<versionNumber(pbrEngine)};
}
export function renderingHint(info:RenderingInfo) {
  if (info.pbr) return info.needsEngine ? msg('native.legacyPbr') : undefined;
  if (info.raytraced) return;
  return info.available?msg('native.noPbr'):msg('native.textureCapability');
}
export function patchRendering(text:string,input:TargetLike,enable:boolean,raiseEngine=false) {
  const doc=strictJson(text);
  const info=renderingInfo(doc,input,'','');
  if (doc?.format_version!==2 || !Array.isArray(doc?.modules) || !doc.modules.some((m:unknown)=>readField(m,'type')==='resources') ||
      doc.modules.some((m:unknown)=>readField(m,'type')!=='resources') ||
      doc.capabilities!==undefined && (!Array.isArray(doc.capabilities) || doc.capabilities.some((c:unknown)=>typeof c!=='string')) ||
      typeof enable!=='boolean' || typeof raiseEngine!=='boolean' || raiseEngine && !enable)
    throw failure('native.renderManifest');
  if (enable) {
    if (!info.available) throw failure('native.textureCapability');
    if (info.needsEngine) {
      if (!raiseEngine) throw failure('native.legacyPbr');
      const engine=doc.header?.min_engine_version;
      if (!Array.isArray(engine) || engine.length!==3 || !engine.every(Number.isInteger) ||
          !versionNumber(engine.join('.'))) throw failure('packs.invalidVersion');
      text=patch(text,['header','min_engine_version'],pbrEngine.split('.').map(Number));
    }
    if (!info.pbr) text=patch(text,['capabilities'],[...doc.capabilities??[],'pbr']);
  } else if (info.pbr) {
    const remaining=doc.capabilities.filter((c:string)=>c!=='pbr');
    text=patch(text,['capabilities'],remaining.length?remaining:undefined);
  }
  return text;
}

// Bound a manifest edit to the same surgical patch used by the inspector.
// Accept editor line ending normalization, never unrelated changes to the pack.
export function renderingChange(before:string,after:string,input:TargetLike) {
  const normalize=(v:string)=>v.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const original=normalize(before),updated=normalize(after);
  if (original===updated) return;
  try {
    const manifest=strictJson(updated);
    const enable=Array.isArray(manifest?.capabilities) && manifest.capabilities.includes('pbr');
    if (normalize(patchRendering(original,input,enable,enable))!==updated) return;
    return {enable,raiseEngine:enable && renderingInfo(strictJson(original),input,'','').needsEngine};
  } catch {return;}
}

export function upgradePointLights(source:string) {
  const doc=strictJson(source);
  const root='minecraft:point_light_settings',body=doc?.[root];
  const colors=body?.colors;
  if (!obj(colors) || !Object.keys(colors).length || !versionNumber(doc.format_version) ||
      versionNumber(doc.format_version)>versionNumber('1.21.120') || Object.keys(body).some(k=>k!=='colors') ||
      Object.keys(doc).some(k=>k!==root && k!=='format_version')) throw failure('native.lightMigration');
  const entries=Object.entries(colors).map(([name,value])=>{
    if (!namespaced(name) || !uniformColor(value)) throw failure('native.lightMigration');
    return [name,{light_type:'point_light',light_color:value}];
  });
  return pretty({format_version:'1.21.120','minecraft:local_light_settings':Object.fromEntries(entries)});
}
