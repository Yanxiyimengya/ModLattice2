import { isFiniteNumber, read as readField, type Fields } from '../../../serialization/values';
import {versionNumber} from '../compatibility/target';
import {msg} from '../../../i18n';
import type {Field} from '../references/graph';
import {Check,namespaced,obj,word} from './check';
import {pointLightsRemoved,type NativeKind} from './registry';
import {frameTime,hasDirectOrbit,waterBounds} from './renderFields';

export const uniformColor=(value:unknown,n=3)=>Array.isArray(value)
  ? value.length===n && value.every(v=>Number.isInteger(v) && v>=0 && v<=255)
  : typeof value==='string' && value.length===2*n+1 && /^#[0-9a-f]+$/i.test(value);
export const textureLayers={color:[3,4],normal:[3,4],heightmap:[1],
  metalness_emissive_roughness:[3,4],metalness_emissive_roughness_subsurface:[4]} as const;
export const isTextureName=(v:unknown):v is string=>word(v) && !v.startsWith('#');
export function layerCandidates(relative:string,value:string) {
  const stem=relative.slice(0,relative.lastIndexOf('/')+1)+value;
  return /\.(png|tga)$/i.test(stem)?[stem]:[stem+'.png',stem+'.tga'];
}
export function checkTextureSet(c:Check,root:string,d:Fields) {
  for (const key of Object.keys(textureLayers)) {
    const value=d[key];
    if (value===undefined && key!=='color') continue;
    if (isTextureName(value)) {
      if (/[\\/:\0]/.test(value) || value==='.' || value==='..') c.add([root,key],msg('native.path'));
    } else if (key==='normal' || key==='heightmap') c.add([root,key],msg('native.missing',{field:key}));
    else {
      const count=key==='metalness_emissive_roughness'?3:4;
      if (!uniformColor(value,count)) c.add([root,key],msg('native.colorShape',{count}));
    }
  }
  for (const pair of [['normal','heightmap'],['metalness_emissive_roughness','metalness_emissive_roughness_subsurface']])
    if (pair.every(k=>d[k]!==undefined)) c.add([root],msg('native.ambiguous',{keys:pair.join(' / ')}));
}

type Bounds=Record<string,[number,number,boolean?]>;
// Single-precision parameters serialized by the official starter sometimes
// round just below their lower limit (notably wave sampleWidth of 0.01).
function range(c:Check,p:Field,v:unknown,min:number,max:number,int=false) {
  if (!int && isFiniteNumber(v) && Math.fround(v)>=Math.fround(min) && Math.fround(v)<=Math.fround(max)) return;
  c.range(p,v,min,max,int);
}
function fields(c:Check,row:unknown,p:Field,bounds:Bounds) {
  if (row===undefined) return;
  if (!obj(row)) return c.add(p,msg('errors.jsonObject'));
  for (const [k,limits] of Object.entries(bounds)) if (row[k]!==undefined) range(c,[...p,k],row[k],...limits);
  if (row.enabled!==undefined) c.require(p,'enabled',row.enabled,v=>typeof v==='boolean');
}
function color(c:Check,p:Field,v:unknown,count=3) {
  if (!uniformColor(v,count)) c.add(p,msg('native.colorShape',{count}));
}
function keyframes(c:Check,p:Field,value:unknown,check:(p:Field,v:unknown)=>void) {
  if (value===undefined) return;
  if (!obj(value)) return check(p,value);
  if (!Object.keys(value).length) c.add(p,msg('native.nonempty'));
  const seen=new Set<number>();
  for(const [k,v] of Object.entries(value)) {
    const n=frameTime(k);
    if (!isFiniteNumber(n) || seen.has(n)) c.add([...p,k],msg('native.timeKey'));
    seen.add(n);
    check([...p,k],v);
  }
}
export function checkRendering(c:Check,kind:NativeKind,root:string,d:Fields,path?:string) {
  const p=[root];
  const numeric=(at:Field,v:unknown)=>{if (!isFiniteNumber(v)) c.add(at,msg('documents.number'));};
  const rgb=(at:Field,v:unknown)=>color(c,at,v);
  switch (kind) {
    case 'pointLights':
      if (versionNumber(c.target.version)>=versionNumber('1.21.120') && versionNumber(c.target.version)<versionNumber(pointLightsRemoved))
        c.add(p,msg('native.oldLights'),true);
      c.require(p,'colors',d.colors,obj);
      if (obj(d.colors)) for (const [key,v] of Object.entries(d.colors)) {
        if (!namespaced(key)) c.add([root,'colors',key],msg('errors.identifier'));
        rgb([root,'colors',key],v);
      }
      break;
    case 'localLights':
      c.gate(['format_version'],'localLights.settings',true);
      for (const [key,v] of Object.entries<unknown>(d)) {
        const at=[root,key];
        if (!namespaced(key)) c.add(at,msg('errors.identifier'));
        if (!obj(v)) {c.add(at,msg('errors.jsonObject'));continue;}
        if (v.light_color!==undefined) rgb([...at,'light_color'],v.light_color);
        if (v.light_type!==undefined) c.one([...at,'light_type'],v.light_type,['static_light','point_light']);
        if (v.light_type==='static_light' && versionNumber(c.target.version)<versionNumber('1.26.10'))
          c.add([...at,'light_type'],msg('native.previewLight'),true,'experiment');
      }
      break;
    case 'cubemap': {
      c.gate(['format_version'],'cubemap.settings',true);
      const at=[root,'lighting'],v=d.lighting;
      fields(c,v,at,{sky_light_contribution:[0,1],directional_light_contribution:[0,1]});
      keyframes(c,[...at,'ambient_light_illuminance'],readField(v,'ambient_light_illuminance'),(p,x)=>range(c,p,x,0,100000));
      for (const k of ['affected_by_atmospheric_scattering','affected_by_volumetric_scattering'])
        if (readField(v,k)!==undefined) c.require(at,k,readField(v,k),x=>typeof x==='boolean');
      break;
    }
    case 'pbr':
      for (const subject of ['blocks','items','actors','particles']) {
        const field='global_metalness_emissive_roughness_subsurface';
        if (d[subject]!==undefined) c.require(p,subject,d[subject],obj);
        if (readField(d,subject,field)!==undefined) color(c,[root,subject,field],readField(d,subject,field),4);
      }
      break;
    case 'shadows':
      if (path?.endsWith('shadows/shadows.json')) c.add(p,msg('native.shadowPath'),true);
      if (d.shadow_style!==undefined) c.one([root,'shadow_style'],d.shadow_style,['blocky_shadows','soft_shadows']);
      if (d.texel_size!==undefined) c.require(p,'texel_size',d.texel_size,n=>typeof n==='number' && Number.isInteger(n) && n>0);
      break;
    case 'water':
      for (const [key,bounds] of Object.entries(waterBounds)) fields(c,d[key],[root,key],bounds);
      if (readField(d.caustics,'texture')!==undefined) c.require([root,'caustics'],'texture',readField(d.caustics,'texture'),v=>typeof v==='string');
      if (d.biome_water_color_contribution!==undefined) {
        const at=[root,'biome_water_color_contribution'];
        c.gate(at,'water.biome_water_color_contribution',true);
        range(c,at,d.biome_water_color_contribution,0,1);
      }
      break;
    case 'colorGrading': {
      const base=d.color_grading,at=[root,'color_grading'];
      if (base!==undefined) c.require(p,'color_grading',base,obj);
      for (const name of ['midtones','highlights','shadows']) {
        const row=readField(base,name),sub=[...at,name];
        fields(c,row,sub,{highlightsMin:[1,4],shadowsMax:[0.1,1]});
        const bounds:Bounds={contrast:[0,4],gain:[0,10],gamma:[0,4],offset:[-1,1],saturation:[0,10]};
        for (const [k,b] of Object.entries(bounds)) if (readField(row,k)!==undefined) {
          const v=readField(row,k);
          if (!Array.isArray(v)||v.length!==3) c.add([...sub,k],msg('native.expected',{type:'float[3]'}));
          else v.forEach((n,i)=>range(c,[...sub,k,i],n,...b));
        }
      }
      fields(c,readField(base,'temperature'),[...at,'temperature'],{temperature:[1000,15000]});
      if (readField(base,'temperature')!==undefined) c.gate([...at,'temperature'],'colorGrading.temperature',true);
      if (readField(base,'temperature','type')!==undefined)
        c.one([...at,'temperature','type'],readField(base,'temperature','type'),['white_balance','color_temperature']);
      if (d.tone_mapping!==undefined)
        c.one([root,'tone_mapping','operator'],readField(d.tone_mapping,'operator'),['reinhard','reinhard_luma','reinhard_luminance','hable','aces','generic']);
      break;
    }
    case 'atmosphere':
      for (const k of ['sky_zenith_color','sky_horizon_color']) keyframes(c,[root,k],d[k],rgb);
      for (const k of ['rayleigh_strength','sun_mie_strength','moon_mie_strength','sun_glare_shape'])
        keyframes(c,[root,k],d[k],numeric);
      if (d.horizon_blend_stops!==undefined) c.require(p,'horizon_blend_stops',d.horizon_blend_stops,obj);
      for (const k of ['min','start','mie_start','max'])
        keyframes(c,[root,'horizon_blend_stops',k],readField(d,'horizon_blend_stops',k),numeric);
      break;
    case 'lighting': {
      fields(c,d.emissive,[root,'emissive'],{desaturation:[0,1]});
      for (const k of ['ambient','sky','directional_lights']) if (d[k]!==undefined) c.require(p,k,d[k],obj);
      if (d.sky!==undefined) c.gate([root,'sky'],'lighting.sky',true);
      for (const [group,k] of [['ambient','color'],['ambient','illuminance'],['sky','intensity']]) {
        const v=readField(d,group,k),at=[root,group,k];
        if (v===undefined) continue;
        if (obj(v)) c.gate(at,'lighting.'+group+'_keyframes',true);
        keyframes(c,at,v,k==='color'?rgb:k==='intensity'?(p,x)=>range(c,p,x,0.1,1):numeric);
      }
      const base=d.directional_lights,at=[root,'directional_lights'];
      const count=versionNumber(c.target.format)<versionNumber('1.21.60')?4:3;
      const celestial=(group:unknown,path:Field)=>{
        keyframes(c,[...path,'orbital_offset_degrees'],readField(group,'orbital_offset_degrees'),numeric);
        for (const k of ['sun','moon']) {
          const row=readField(group,k);
          if (row===undefined) continue;
          c.require(path,k,row,obj);
          keyframes(c,[...path,k,'illuminance'],readField(row,'illuminance'),numeric);
          keyframes(c,[...path,k,'color'],readField(row,'color'),(p,v)=>color(c,p,v,count));
        }
      };
      // Stock biome lighting uses direct sun/moon in 1.21.70, and orbital in 1.21.80.
      if (hasDirectOrbit(base)) {
        if (readField(base,'orbital')!==undefined) c.add(at,msg('native.ambiguous',{keys:'orbital / sun / moon'}));
        else if (versionNumber(c.target.format)>=versionNumber('1.21.80')) c.add(at,msg('native.oldOrbit'),true);
        celestial(base,at);
      }
      if (readField(base,'orbital')!==undefined) {
        c.gate([...at,'orbital'],'lighting.orbital',true);
        c.require(at,'orbital',readField(base,'orbital'),obj);
        if (obj(readField(base,'orbital'))) celestial(readField(base,'orbital'),[...at,'orbital']);
      }
      if (readField(base,'flash')!==undefined) {
        c.gate([...at,'flash'],'lighting.flash',true);
        c.require(at,'flash',readField(base,'flash'),obj);
        if (readField(base,'flash','color')!==undefined) rgb([...at,'flash','color'],readField(base,'flash','color'));
        if (readField(base,'flash','illuminance')!==undefined) numeric([...at,'flash','illuminance'],readField(base,'flash','illuminance'));
      }
      break;
    }
  }
}
