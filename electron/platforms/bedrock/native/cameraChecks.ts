import { read as readField, type Fields } from '../../../serialization/values';
import { versionNumber } from '../compatibility/target';
import { msg } from '../../../i18n';
import { id, namespaced, obj, word, type Check } from './check';
import type { NativeKind } from './registry';

const custom=(v:unknown)=>namespaced(v) && !v.startsWith('minecraft:');
export const canInherit=(v:string)=>!v.startsWith('minecraft:') ||
  ['minecraft:free','minecraft:fixed_boom','minecraft:follow_orbit'].includes(v);

export function checkCamera(c:Check,kind:NativeKind,root:string,d:Fields) {
  const p=[root];
  if (kind==='camera') {
    c.require(p,'identifier',d.identifier,custom);
    c.require(p,'inherit_from',d.inherit_from,namespaced);
    if (word(d.inherit_from) && !canInherit(d.inherit_from))
      c.add([...p,'inherit_from'],msg('native.cameraParent'),d.inherit_from==='minecraft:control_scheme_camera','unverified');
    for (const k of ['pos_x','pos_y','pos_z','rot_x','rot_y']) if (d[k]!==undefined) c.require(p,k,d[k],Number.isFinite);
    if (d.control_scheme!==undefined) c.gate([...p,'control_scheme'],
      d.control_scheme==='camera_relative_strafe'?'camera.strafe':'camera.control_scheme');
    const a=d.aim_assist,at=[...p,'aim_assist'];
    if (a===undefined) return;
    c.gate(at,'resource.aimPreset');
    if (d.inherit_from==='minecraft:free') c.add(at,msg('native.thirdPerson'),true);
    if (!obj(a)) return c.add(at,msg('errors.jsonObject'));
    if (a.preset!==undefined) c.require(at,'preset',a.preset,namespaced);
    if (a.target_mode!==undefined) c.one([...at,'target_mode'],a.target_mode,['angle','distance']);
    if (a.angle!==undefined) {
      if (!Array.isArray(a.angle)||a.angle.length!==2) c.add([...at,'angle'],msg('native.expected',{type:'[X, Y]'}));
      else a.angle.forEach((v:unknown,i:number)=>c.range([...at,'angle',i],v,10,90));
    }
    if (a.distance!==undefined) c.range([...at,'distance'],a.distance,1,16);
    return;
  }
  if (versionNumber(c.target.format)<versionNumber('1.21.50')) c.add(['format_version'],msg('compatibility.format',
    {name:root,required:'1.21.50',version:c.target.format??''}),false,'format');
  if (kind==='aimCategories') {
    const keys=new Set<string>();
    c.array([...p,'categories'],d.categories).forEach((row,i)=>{
      const at=[...p,'categories',i];
      const name=readField(row,'name');
      if (typeof name!=='string' || !id(name) || keys.has(name)) c.add([...at,'name'],msg('errors.identifierMissing'));
      else keys.add(name);
      for (const field of ['entity_default','block_default']) if (readField(row,field)!==undefined)
        c.require(at,field,readField(row,field),Number.isFinite);
      if (readField(row,'priorities')!==undefined) c.require(at,'priorities',readField(row,'priorities'),obj);
      for (const field of ['entities','blocks']) {
        const map=readField(row,'priorities',field),path=[...at,'priorities',field];
        if (map===undefined) continue;
        if (!obj(map)) c.add(path,msg('errors.jsonObject'));
        else for (const key of Object.keys(map)) c.require(path,key,map[key],Number.isFinite);
      }
    });
  } else if (kind==='aimPreset') {
    c.require(p,'identifier',d.identifier,custom);
    for (const field of ['default_item_settings','hand_settings']) if (d[field]!==undefined) c.require(p,field,d[field],id);
    if (d.item_settings!==undefined) {
      c.require(p,'item_settings',d.item_settings,obj);
      if (obj(d.item_settings)) for (const [key,v] of Object.entries(d.item_settings))
        c.require([...p,'item_settings'],key,v,id);
    }
  }
}
