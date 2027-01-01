import { read as readField } from '../../../serialization/values';
import { msg } from '../../../i18n';
import { id, list, obj, word, type Check } from './check';
import type { NativeLink } from './links';
import type { NativeKind } from './registry';
import type { Field } from '../references/graph';

const validPath=(v:unknown)=>word(v) && !v.includes('\\') && !v.includes(':') &&
  v.split('/').every(x=>!!x && x!=='.' && x!=='..');
const positive=(v:unknown)=>typeof v==='number' && Number.isInteger(v) && v>0;
const border=(v:unknown)=>typeof v==='number' && Number.isInteger(v) && v>=0;

export function checkInterface(c:Check,kind:NativeKind,d:unknown) {
  if (!obj(d)) return c.add([],msg('errors.jsonObject'));
  switch(kind) {
    case 'uiDefs':
      c.array(['ui_defs'],d.ui_defs,true).forEach((path,i)=>{
        if (typeof path!=='string' || !validPath(path) || !path.endsWith('.json')) c.add(['ui_defs',i],msg('native.path'));
      });
      break;
    case 'uiVariables':
      for (const k of Object.keys(obj(d)?d:{})) if (!k.startsWith('$') || k.length===1)
        c.add([k],msg('native.expected',{type:'$variable'}));
      break;
    case 'uiScreen':
      c.require([],'namespace',d.namespace,id);
      for (const [key,v] of Object.entries(d)) {
        if (key==='namespace'||key.startsWith('$')) continue;
        if (!obj(v)) c.add([key],msg('errors.jsonObject'));
        else if (v.controls!==undefined && !Array.isArray(v.controls) && !word(v.controls))
          c.add([key,'controls'],msg('native.expected',{type:'controls[]'}));
      }
      break;
    case 'uiTexture':
      // Some stock UI textures have a companion sprite sheet index. Keep its
      // metadata and source dimensions intact instead of assuming nine-slice.
      if (Array.isArray(d.frames) && obj(d.meta)) {
        d.frames.forEach((entry,i)=>{
          const at=['frames',i,'frame'];
          for (const k of ['x','y','w','h']) c.require(at,k,entry?.frame?.[k],k==='x'||k==='y'?border:positive);
        });
        return;
      }
      if (!('base_size' in d) && !('nineslice_size' in d)) {
        c.add([],msg('native.unknown',{name:'textures/ui'}),true,'unverified');
        return;
      }
      // Older hotbar end caps ship with four values. Do not reinterpret the tuple.
      if (list(d.base_size).length===4 && list(d.base_size).every(positive)) c.add(['base_size'],msg('native.legacy'),true);
      else c.require([],'base_size',d.base_size,v=>list(v).length===2 && list(v).every(positive));
      if (d.nineslice_size!==undefined)
        c.require([],'nineslice_size',d.nineslice_size,v=>border(v)||list(v).length===4&&list(v).every(border));
      if (d.tiled!==undefined) c.require([],'tiled',d.tiled,v=>typeof v==='boolean');
      break;
  }
}

export function uiDefinitions(kind:NativeKind,d:unknown) {
  const entries=new Map<string,string>();
  if (kind==='uiScreen' && obj(d) && word(d.namespace)) {
    for (const key of Object.keys(d)) {
      if (key==='namespace'||key.startsWith('$')||!obj(readField(d,key))) continue;
      // Variations of the same element may inherit different base controls.
      const name=key.split('@')[0];
      if (name) entries.set(readField(d,'namespace')+'.'+name,key);
    }
  }
  if (kind==='uiVariables') for (const key of Object.keys(d??{})) if (key.startsWith('$')) entries.set(key,key);
  return entries;
}

// Resolve literal references only. Dynamic bindings, expressions and variables
// shadowed by local declarations are intentionally not hard dependencies.
export function uiLinks(kind:NativeKind,d:unknown,relative:string):NativeLink[] {
  const links:NativeLink[]=[];
  if (kind==='uiDefs') {
    list(readField(d,'ui_defs')).forEach((id,i)=>{
      if (word(id)) links.push({type:'uiScreen',id,field:['ui_defs',i]});
    });
  } else if (kind==='uiTexture') {
    if (relative) links.push({type:'texture',id:relative.replace(/\.json$/,''),field:[],companion:true});
  } else if (kind==='uiScreen'||kind==='uiVariables') {
    function walk(node:unknown,field:Field,locals:Set<string>) {
      if (Array.isArray(node)) return node.forEach((v,i)=>walk(v,[...field,i],locals));
      if (!obj(node)) return;
      const keys=Object.keys(node).filter(k=>k.startsWith('$'));
      const scope=keys.length?new Set([...locals,...keys.map(k=>k.split('|')[0])]):locals;
      for (const [key,v] of Object.entries(node)) {
        const at=[...field,key];
        const ref=key.split('@')[1];
        if (ref && /^[\w.-]+$/.test(ref) && word(readField(d,'namespace')))
          links.push({type:'uiControl',id:ref.includes('.')?ref:readField(d,'namespace')+'.'+ref,field:at,key:true});
        if (word(v)) {
          if (v.startsWith('textures/') && (key==='texture'||key.startsWith('$')))
            links.push({type:'texture',id:v,field:at});
          if (kind==='uiScreen' && /^\$[\w.-]+$/.test(v) && !scope.has(v))
            links.push({type:'uiVariable',id:v,field:at});
        } else walk(v,at,scope);
      }
    }
    walk(d,[],new Set());
  }
  return links;
}
