import { isFiniteNumber, read as readField, text as readText, type Fields } from '../../../serialization/values';
import {capability} from '../compatibility/bedrock';
import {context,requireAllowed,versionNumber,type TargetLike} from '../compatibility/target';
import {vanillaDecision} from '../compatibility/vanilla';
import {failure,msg} from '../../../i18n';
import type {Field} from '../references/graph';
import {id,obj,word,type Check} from './check';
import {uniformColor} from './renderChecks';

export const clientRoot='minecraft:client_biome';
export const visualKinds=['fog','atmosphere','lighting','colorGrading','water','cubemap'] as const;
export type VisualKind=typeof visualKinds[number];
export function visualSlot(kind:VisualKind) {
  const key=(kind==='colorGrading'?'color_grading':kind)+'_identifier';
  const component='minecraft:'+(kind==='fog'?'fog_appearance':key);
  const gate=kind==='fog'?'clientBiome.document':kind==='cubemap'?'clientBiome.cubemap_identifier':'clientBiome.visuals';
  const format=kind==='fog'?'1.21.40':kind==='cubemap'?'1.21.130':'1.21.70';
  return {key,component,gate,format};
}
const ambient='minecraft:ambient_sounds';

export function checkClientBiome(c:Check,root:string,d:Fields) {
  const components=d.components,p=[root,'components'];
  const fv=versionNumber(c.target.format);
  c.gate(['format_version'],'clientBiome.document',true);
  if (fv>=versionNumber('1.21.90') && word(readField(d.description,'identifier')) &&
    !/^[a-z0-9._%+-]+:[a-z0-9._%+-]+$/.test(readText(readField(d.description,'identifier'))??''))
    c.add([root,'description','identifier'],msg('native.visualIdFormat'));
  for (const kind of visualKinds) {
    const {key,component,gate}=visualSlot(kind);
    const value=readField(components,component);
    if (value===undefined) continue;
    if (kind!=='fog') c.gate([...p,component],gate,true);
    c.require([...p,component],key,readField(value,key),id);
  }
  for (const name of ['dry_foliage_color','precipitation','ambient_sounds','biome_music']) {
    const k='minecraft:'+name;
    if (readField(components,k)!==undefined) c.gate([...p,k],'clientBiome.'+name,true);
  }
  const musicKey='minecraft:biome_music',music=readField(components,musicKey);
  if (music!==undefined) {
    c.require(p,musicKey,music,obj);
    const at=[...p,musicKey];
    // A missing field uses dimension music. An empty string requests silence.
    if (readField(music,'music_definition')!==undefined) c.require(at,'music_definition',readField(music,'music_definition'),v=>typeof v==='string');
    if (readField(music,'volume_multiplier')!==undefined) c.range([...at,'volume_multiplier'],readField(music,'volume_multiplier'),0,1);
    if (readField(music,'underwater_music')!==undefined) {
      c.require(at,'underwater_music',readField(music,'underwater_music'),v=>typeof v==='boolean');
      if (fv<versionNumber('1.21.120')) c.add([...at,'underwater_music'],msg('native.musicUnderwater'),true,'unverified');
    }
  }
  const sounds=readField(components,ambient);
  if (sounds!==undefined) {
    c.require(p,ambient,sounds,obj);
    for (const name of ['mood','loop','addition','underwater_mood','underwater_loop','underwater_addition']) {
      const sound=readField(sounds,name);
      if (sound===undefined) continue;
      const at=[...p,ambient,name];
      if (name.startsWith('underwater_')) c.gate(at,'clientBiome.underwater',true);
      if (!name.endsWith('addition')) {
        if (typeof sound!=='string') c.add(at,msg('native.expected',{type:'string'}));
      } else if (fv>=versionNumber('1.21.120')) {
        if (!obj(sound)) c.add(at,msg('native.visualLegacySound'));
        else {
          c.require(at,'asset',sound.asset);
          c.range([...at,'chance'],sound.chance,0,1);
        }
      } else if (typeof sound!=='string') c.add(at,msg('native.visualLegacySound'));
    }
  }
  const precipitation=readField(components,'minecraft:precipitation');
  if (precipitation!==undefined) {
    c.require(p,'minecraft:precipitation',precipitation,obj);
    for (const k of ['ash','blue_spores','red_spores','white_ash']) if (readField(precipitation,k)!==undefined)
      c.require([...p,'minecraft:precipitation'],k,readField(precipitation,k),Number.isFinite);
  }
  for (const name of ['water_appearance','grass_appearance','foliage_appearance','dry_foliage_color','sky_color']) {
    const k='minecraft:'+name,body=readField(components,k);
    if (body===undefined) continue;
    if (!obj(body)) {c.require(p,k,body,obj);continue;}
    const key=name==='water_appearance'?'surface_color':name==='sky_color'?'sky_color':'color';
    const value=body[key];
    const map=name==='grass_appearance' || name==='foliage_appearance';
    if (value!==undefined || name==='sky_color' || name==='dry_foliage_color') {
      if (map && obj(value)) {
        const options=name==='grass_appearance'?['grass','swamp_grass']:['foliage','birch','evergreen','mangrove_swamp_foliage','swamp_foliage'];
        if (name==='foliage_appearance' && fv>=versionNumber('1.21.70')) options.push('dry_foliage');
        c.one([...p,k,key,'color_map'],value.color_map,options);
      } else if (!uniformColor(value)) c.add([...p,k,key],msg('native.colorShape',{count:3}));
    }
    if (name==='water_appearance' && body.surface_opacity!==undefined) c.range([...p,k,'surface_opacity'],body.surface_opacity,0,1);
    if (name==='grass_appearance' && body.grass_is_shaded!==undefined) {
      c.gate([...p,k,'grass_is_shaded'],'clientBiome.grass_is_shaded',true);
      c.require([...p,k],'grass_is_shaded',body.grass_is_shaded,v=>typeof v==='boolean');
    }
  }
}

export interface VisualEdit {kind:VisualKind;identifier?:string;clear?:boolean;raiseFormat?:boolean;legacyChance?:string}
export function visualState(doc:unknown,target:TargetLike,kind:VisualKind) {
  const {key,component,format,gate}=visualSlot(kind);
  const d=readField(doc,clientRoot),existing=readField(d,'components',component);
  const check=capability(context(target,format),gate);
  const upgrade=versionNumber(readField(doc,'format_version'))<versionNumber(format);
  const identifier=readField(d,'description','identifier');
  const qualify=upgrade && versionNumber(format)>=versionNumber('1.21.90') && word(identifier) && !identifier.includes(':');
  const addition=readField(d,'components',ambient,'addition');
  return {kind,format,check,upgrade,current:readText(readField(existing,key))??null,
    removable:obj(existing) && Object.keys(existing).length===1 && Object.hasOwn(existing,key),
    qualify:qualify?'minecraft:'+identifier:null,
    sound:upgrade && versionNumber(format)>=versionNumber('1.21.120') && typeof addition==='string'?addition:null};
}

export function visualPlan(doc:unknown,target:TargetLike,edit:VisualEdit) {
  if (!visualKinds.includes(edit.kind) || !obj(readField(doc,clientRoot,'components')) || !versionNumber(readField(doc,'format_version')))
    throw failure('native.visualItem');
  const {component,key}=visualSlot(edit.kind);
  const path=[clientRoot,'components',component],state=visualState(doc,target,edit.kind);
  const changes:{keys:Field;value:unknown}[]=[];
  if (edit.clear) {
    if (edit.identifier!==undefined || edit.raiseFormat || edit.legacyChance!==undefined) throw failure('native.visualItem');
    if (!state.removable) throw failure('native.visualPreserve');
    return [{keys:path,value:undefined}];
  }
  requireAllowed(state.check);
  if (!id(edit.identifier) || edit.identifier===state.current || !state.upgrade && edit.raiseFormat ||
    state.sound===null && edit.legacyChance!==undefined) throw failure('native.visualItem');
  if (state.upgrade) {
    if (!edit.raiseFormat) throw failure('native.visualUpgrade',{format:state.format});
    changes.push({keys:['format_version'],value:state.format});
    if (state.qualify) {
      if (!vanillaDecision(target,state.qualify,'biome').allowed) throw failure('native.visualUnknown');
      changes.push({keys:[clientRoot,'description','identifier'],value:state.qualify});
    }
    if (state.sound!==null) {
      const chance=Number(edit.legacyChance);
      if (!word(state.sound) || !word(edit.legacyChance) || !/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(edit.legacyChance) || !isFiniteNumber(chance))
        throw failure('native.range',{min:0,max:1});
      // Replace the named leaf only. Preserve every other sound and extension.
      const keys=[clientRoot,'components',ambient,'addition'];
      changes.push({keys,value:undefined},{keys,value:{asset:state.sound,chance}});
    }
  }
  changes.push({keys:[...path,key],value:edit.identifier});
  return changes;
}

const musicComponent='minecraft:biome_music';
export const musicModes=['default','silent','definition'] as const;
export interface MusicEdit {
  mode:typeof musicModes[number]|'upgradeFormat';
  key?:string;
  volume?:string;
  raiseFormat?:boolean;
}
export function musicState(doc:unknown,target:TargetLike) {
  const row=readField(doc,clientRoot,'components',musicComponent);
  const key=readText(readField(row,'music_definition'));
  const format='1.21.50';
  const mode:typeof musicModes[number]=key===undefined?'default':key===''?'silent':'definition';
  const legacyAudio=readField(doc,'format_version')==='1.21.40' && (obj(row) || obj(readField(doc,clientRoot,'components',ambient)));
  const volume=readField(row,'volume_multiplier'), underwater=readField(row,'underwater_music');
  return {mode,key,volume:typeof volume==='number'?volume:undefined,underwater:typeof underwater==='boolean'?underwater:undefined,format,
    legacyAudio,upgrade:versionNumber(readField(doc,'format_version'))<versionNumber(format),
    check:capability(context(target,format),'clientBiome.biome_music')};
}

// Omitted key and empty string have different game semantics. Update only
// owned leaves so later fields (e.g. underwater_music) survive intact.
export function musicPlan(doc:unknown,target:TargetLike,edit:MusicEdit):{keys:Field;value:unknown}[] {
  const components=readField(doc,clientRoot,'components');
  const row=readField(components,musicComponent);
  if (edit.mode==='upgradeFormat') {
    const state=musicState(doc,target);
    if (!state.legacyAudio || edit.key!==undefined || edit.volume!==undefined || !edit.raiseFormat)
      throw failure('native.musicEdit');
    requireAllowed(state.check);
    return [{keys:['format_version'],value:state.format}];
  }
  if (!musicModes.includes(edit.mode) || !obj(components) || row!==undefined && !obj(row) ||
      !versionNumber(readField(doc,'format_version')) || (edit.mode==='definition'?!word(edit.key):edit.key!==undefined))
    throw failure('native.musicEdit');
  const state=musicState(doc,target);
  const base=[clientRoot,'components',musicComponent];
  const changes:{keys:Field;value:unknown}[]=[];
  const key=edit.mode==='default'?undefined:edit.mode==='silent'?'':edit.key;
  let volume=state.volume;
  if (edit.volume!==undefined) {
    if (edit.volume==='inherit') volume=undefined;
    else {
      if (!word(edit.volume) || !/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(edit.volume))
        throw failure('native.range',{min:0,max:1});
      volume=Number(edit.volume);
    }
  }
  const clear=key===undefined && volume===undefined && row!==undefined &&
    Object.keys(row).every(k=>k==='music_definition' || k==='volume_multiplier');
  if (clear) {
    if (edit.raiseFormat) throw failure('native.musicEdit');
    return [{keys:base,value:undefined}];
  }
  requireAllowed(state.check);
  if (state.upgrade) {
    if (!edit.raiseFormat) throw failure('native.visualUpgrade',{format:state.format});
    changes.push({keys:['format_version'],value:state.format});
  } else if (edit.raiseFormat) throw failure('native.musicEdit');
  if (key!==row?.music_definition) changes.push({keys:[...base,'music_definition'],value:key});
  if (volume!==row?.volume_multiplier) changes.push({keys:[...base,'volume_multiplier'],value:volume});
  if (!changes.length) throw failure('native.musicEdit');
  return changes;
}
