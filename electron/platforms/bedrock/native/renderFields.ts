import { read as readField } from '../../../serialization/values';
import {versionNumber} from '../compatibility/target';
import {obj} from './check';
import {profile} from './registry';

export const renderKinds=['lighting','atmosphere','cubemap','water'] as const;
export type RenderKind=typeof renderKinds[number];
export const hasRenderFields=(kind:unknown):kind is RenderKind=>renderKinds.some(k=>k===kind);
export const orbitFields=['sun','moon','orbital_offset_degrees'] as const;
export const hasDirectOrbit=(row:unknown)=>orbitFields.some(k=>readField(row,k)!==undefined);
export const modernOrbit=(doc:unknown)=>versionNumber(readField(doc,'format_version'))>=versionNumber('1.21.80');
export const waterBounds={
  particle_concentrations:{chlorophyll:[0,10],cdom:[0,15],suspended_sediment:[0,300]},
  waves:{depth:[0,3],direction_increment:[0,360],frequency:[0.01,3],frequency_scaling:[0,2],
    mix:[0,1],pull:[-1,1],octaves:[1,30,true],sampleWidth:[0.01,1],shape:[1,10],speed:[0.01,10],speed_scaling:[0,2]},
  caustics:{frame_length:[0.01,5],power:[1,6,true],scale:[0.1,5]}
} satisfies Record<string,Record<string,[number,number,boolean?]>>;

export interface RenderField {
  key:string;
  type:'number'|'boolean'|'rgb'|'rgba';
  frames?:boolean;
  min?:number;
  max?:number;
  integer?:boolean;
  format?:string;
  frameFormat?:string;
}
export function renderFields(kind:RenderKind,doc:unknown):RenderField[] {
  const body=readField(doc,profile(kind).root!);
  if (!obj(body)) return [];
  const fields:RenderField[]=[];
  const add=(key:string,extra:Partial<RenderField>={})=>fields.push({key,type:'number',...extra});
  const animated={frames:true};
  const newer={frames:true,frameFormat:'1.26.0'};
  if (kind==='lighting') {
    add('ambient.color',{type:'rgb',...newer});
    add('ambient.illuminance',newer);
    add('sky.intensity',{min:0.1,max:1,format:'1.21.70',...newer});
    const direct=hasDirectOrbit(body.directional_lights);
    const path='directional_lights.'+(!direct && modernOrbit(doc)?'orbital.':'');
    const type=versionNumber(readField(doc,'format_version'))<versionNumber('1.21.60')?'rgba':'rgb';
    for (const k of ['sun','moon']) {
      add(path+k+'.color',{type,...animated});
      add(path+k+'.illuminance',animated);
    }
    add(path+'orbital_offset_degrees',animated);
    add('directional_lights.flash.color',{type:'rgb',format:'1.21.80'});
    add('directional_lights.flash.illuminance',{format:'1.21.80'});
    add('emissive.desaturation',{min:0,max:1});
  } else if (kind==='atmosphere') {
    for (const k of ['sky_zenith_color','sky_horizon_color']) add(k,{type:'rgb',...animated});
    for (const k of ['rayleigh_strength','sun_mie_strength','moon_mie_strength','sun_glare_shape']) add(k,animated);
    for (const k of ['min','start','mie_start','max']) add('horizon_blend_stops.'+k,animated);
  } else if (kind==='cubemap') {
    add('lighting.ambient_light_illuminance',{min:0,max:100000,...animated});
    add('lighting.sky_light_contribution',{min:0,max:1});
    add('lighting.directional_light_contribution',{min:0,max:1});
    add('lighting.affected_by_atmospheric_scattering',{type:'boolean'});
    add('lighting.affected_by_volumetric_scattering',{type:'boolean'});
  } else {
    add('biome_water_color_contribution',{min:0,max:1,format:'1.26.0'});
    for (const [group,bounds] of Object.entries(waterBounds)) {
      if (group!=='particle_concentrations') add(group+'.enabled',{type:'boolean'});
      for (const [key,[min,max,integer]] of Object.entries(bounds)) add(group+'.'+key,{min,max,integer});
    }
  }
  return fields;
}
export function renderValue(kind:RenderKind,doc:unknown,spec:RenderField) {
  return spec.key.split('.').reduce((o,k)=>readField(o,k),readField(doc,profile(kind).root!));
}

export function frameTime(key:string) {
  if (typeof key!=='string'||key.length>80||!/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(key)) return NaN;
  const n=Number(key);
  return n>=0 && n<=1?n:NaN;
}
export function sortedFrames(value:unknown) {
  return obj(value)?Object.keys(value).map(key=>({key,time:frameTime(key),value:value[key]})).sort((a,b)=>a.time-b.time):[];
}
