import {read,record,array} from '../../../electron/serialization/values';
import {colorHex,sampleTrack} from '../../../electron/platforms/bedrock/native/renderTrack';
import type {NativeKind} from '../../../electron/platforms/bedrock/native/registry';

export type SampleSettings=Partial<Record<NativeKind,unknown>>;
export type EnvironmentSource={settings:SampleSettings;renderDistance?:number;keyTime?:number;emitter?:unknown;block?:string};
export type EnvironmentFrame=ReturnType<typeof environmentFrame>;
const clamp=(x:number,max=1)=>Math.min(max,Math.max(x,0));
function mix(a:string,b:string,amount:number) {
  return '#'+[1,3,5].map(i=>{
    const c=(s:string)=>parseInt(s.slice(i,i+2),16);
    return Math.round(c(a)+(c(b)-c(a))*clamp(amount)).toString(16).padStart(2,'0');
  }).join('');
}
// An authored air color describes daylight, not emission. Approximate
// scattering in linear light, without darkening the sky gradient twice.
function airColor(hex:string,sky:string,day:number,altitude:number,exposure:number) {
  const linear=(v:number)=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
  const srgb=(v:number)=>v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055;
  const diffuse=day*day*(3-2*day);
  const direct=Math.max(0,altitude);
  return '#'+[1,3,5].map(i=>{
    const read=(s:string)=>linear(parseInt(s.slice(i,i+2),16)/255);
    // Skylight remains after sunset. An overhead sun restores the full tint.
    const light=direct+(1-direct)*(.55*diffuse+.15*read(sky));
    return Math.round(255*srgb(clamp(read(hex)*light*exposure))).toString(16).padStart(2,'0');
  }).join('');
}
const average=(v:unknown)=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)?clamp((v[0]+v[1]+v[2])/3,4):1;

// Vanilla plains. An authored water entry replaces this entire preset,
// so a pack without a transition takes effect immediately.
const plainsWater={
  fog_start:0,fog_end:60,fog_color:'#44AFF5',render_distance_type:'fixed',
  transition_fog:{init_fog:{fog_start:0,fog_end:.01,fog_color:'#44AFF5',render_distance_type:'fixed'},
    min_percent:.25,mid_seconds:5,mid_percent:.6,max_seconds:30}
};
type Fog={fog:string;near:number;far:number;fixed:boolean};
export function immersionAt(frame:EnvironmentFrame,seconds:number,renderDistance:number){
  const to=frame.immersion,t=frame.transition;
  if(!t||seconds>=t.end)return to;
  const f=clamp(seconds<t.mid?t.start+(t.half-t.start)*seconds/t.mid:
    t.half+(1-t.half)*(seconds-t.mid)/(t.end-t.mid));
  const from=t.initial;
  const convert=(p:Fog,key:'near'|'far')=>p[key]*(p.fixed?1:renderDistance);
  const lerp=(key:'near'|'far')=>convert(from,key)*(1-f)+convert(to,key)*f;
  return {fog:mix(from.fog,to.fog,f),near:lerp('near'),far:lerp('far'),fixed:true,submerged:true};
}

// Bedrock keys span noon to noon. Preserve an explicit 1 during a draft
// instead of folding it onto the first authored key.
export const hourAtKey=(time:number)=>(time*24+12)%24;
export const keyAtHour=(hour:number)=>((hour+12)%24)/24;
export function environmentFrame(source:EnvironmentSource,hour:number,submerged=false) {
  const {settings,emitter,block}=source;
  const time=source.keyTime??keyAtHour(hour);
  if(source.keyTime!==undefined)hour=hourAtKey(time);
  const scalar=(v:unknown,fallback:number)=>{
    const s=sampleTrack(v,time);
    return typeof s==='number'?s:fallback;
  };
  const color=(v:unknown,fallback:string)=>{
    const s=sampleTrack(v,time);
    return typeof s==='string'?s.slice(0,7):fallback;
  };
  const atmosphere=record(settings.atmosphere), lighting=record(settings.lighting);
  const cube=record(read(settings,'cubemap','lighting'));
  const grading=record(read(settings,'colorGrading','color_grading','midtones'));
  const direction=record(lighting.directional_lights);
  const orbit=record(direction.orbital??direction);
  const angle=(hour-6)*Math.PI/12;
  const height=Math.sin(angle),daylight=clamp(height*1.7+.27);
  const dusk=clamp(1-Math.abs(height)*3.1);
  const direct=record(height>=0?orbit.sun:orbit.moon);
  const haze=clamp(scalar(atmosphere?.rayleigh_strength,5)/38);
  const components=read(settings,'clientBiome','components');
  const skyColor=color(read(components,'minecraft:sky_color','sky_color'),'#78A7FF');
  const rim=color(atmosphere?.sky_horizon_color,'#C0D8FF');
  const horizon=mix(mix('#202840',rim,daylight),'#FA9967',dusk*.78);
  const sky=mix('#08112A',mix(color(atmosphere?.sky_zenith_color,skyColor),rim,haze),daylight);
  const exposure=clamp(scalar(read(lighting,'sky','intensity'),1),2);
  const medium=(distance:unknown,underwater:boolean,tint:string)=>{
    const fixed=distance?read(distance,'render_distance_type')==='fixed':underwater;
    const near=scalar(read(distance,'fog_start'),underwater?0:fixed?16:.4);
    const far=Math.max(near+.01,scalar(read(distance,'fog_end'),fixed?underwater?60:64:1));
    const authored=color(read(distance,'fog_color'),'');
    const fog=authored&&!underwater?airColor(authored,horizon,daylight,height,exposure):authored||tint;
    return {fog,near,far,fixed,submerged:underwater};
  };
  const appearance=record(read(components,'minecraft:water_appearance'));
  const water=record(read(settings,'fog','distance','water')??plainsWater);
  const immersion=medium(water,true,plainsWater.fog_color);
  const t=record(water.transition_fog);
  const start=clamp(scalar(t?.min_percent,0)),mid=Math.max(0,scalar(t?.mid_seconds,0));
  const end=Math.max(mid,scalar(t?.max_seconds,0));
  const transition=t?.init_fog&&end>0?{
    initial:medium(t.init_fog,true,immersion.fog),start,mid,end,
    half:mid?Math.max(start,clamp(scalar(t.mid_percent,mid/end))):start
  }:undefined;
  const mer=array(read(settings,'pbr','blocks','global_metalness_emissive_roughness_subsurface'));

  const intensity=(v:unknown,fallback:number)=>clamp(Math.log1p(Math.max(0,scalar(v,fallback))*30)/Math.log(31),3);
  const glow=height>=0?atmosphere?.sun_mie_strength:atmosphere?.moon_mie_strength;
  return {
    hour,angle,daylight,dusk,sky,horizon,exposure,renderDistance:source.renderDistance,
    tilt:scalar(orbit?.orbital_offset_degrees,12)*Math.PI/180,
    glow:clamp(scalar(glow,1),8),glare:clamp(scalar(atmosphere?.sun_glare_shape,1),12),
    ambient:color(read(lighting,'ambient','color'),mix('#8198D4','#FAFCFF',daylight)),
    ambientPower:(.4+2.13*Math.sqrt(daylight))*intensity(read(lighting,'ambient','illuminance'),.03)*5.35,
    sun:color(direct?.color,height>=0?mix('#FFF6E5','#FF964D',dusk):'#ACC9FF'),
    sunPower:(.25+.59*daylight)*intensity(direct?.illuminance,1),
    // Cubemap illumination does not change the lights on terrain.
    cubeAmbient:Math.log1p(clamp(scalar(cube?.ambient_light_illuminance,5.625),100000))/Math.log(6.625),
    cubeSky:clamp(scalar(cube?.sky_light_contribution,1)),
    cubeSun:clamp(scalar(cube?.directional_light_contribution,1)),
    scattering:cube?.affected_by_atmospheric_scattering!==false,
    ...(submerged?immersion:medium(read(settings,'fog','distance','air'),false,horizon)),immersion,transition,
    water:color(appearance?.surface_color,plainsWater.fog_color),
    opacity:clamp(scalar(appearance?.surface_opacity,.65)),
    soft:read(settings,'shadows','shadow_style')==='soft_shadows',block,
    emitter:colorHex(emitter)?.slice(0,7)??'#FFC174',
    grass:color(read(components,'minecraft:grass_appearance','color'),''),
    foliage:color(read(components,'minecraft:foliage_appearance','color'),''),
    metal:clamp(scalar(mer?.[0],0)/255),emission:clamp(scalar(mer?.[1],0)/255),rough:clamp(scalar(mer?.[2],230)/255),
    saturation:average(grading?.saturation),contrast:average(grading?.contrast)
  };
}
