import { projectPath } from '../../../../agent/content';
import { classify } from '../../catalog';
import { plugin } from '../../compatibility/resources';
import { classifyNative, isNative, profile } from '../../native/registry';
import {overrideSource,subpackLocation} from '../../native/subpacks';
import type { Roots } from '../../compatibility/resources';

// Logical pack paths are the only targets the authority can grant. The
// workspace resolves the actual indexed file, even for a flat pack.
const bp = /^(?:blocks|entities|spawn_rules|recipes|trading|loot_tables|animation_controllers|animations)\/.+\.json$/;
const rp = /^(?:entity|attachables|render_controllers|models|particles|animation_controllers|animations)\/.+\.json$/;
export const scriptFile = (name: string) => /^scripts\/.+\.[jt]s$/.test(name) && !name.endsWith('.d.ts');
export function editable(resource: string) {
  if (!projectPath(resource) || resource.length>256) return false;
  const name=resource.slice(3);
  const side=resource.startsWith('BP/')?'bp':resource.startsWith('RP/')?'rp':undefined;
  const loc=subpackLocation(resource,{rp:'RP/'});
  if (loc) return !loc.unsafe && loc.relative.endsWith('.json') && overrideSource(loc.relative);
  if (side && classifyNative(name,side)) return true;
  return resource.startsWith('BP/') ? bp.test(name) || scriptFile(name) || /^functions\/.+\.mcfunction$/.test(name)
    : resource.startsWith('RP/') && rp.test(name);
}
export function logical(path:string, roots:Roots) {
  if (roots.world || !projectPath(path)) return;
  for (const side of ['bp','rp'] as const) {
    const root=roots[side];
    if (root!==undefined && path.startsWith(root)) {
      const resource=side.toUpperCase()+'/'+path.slice(root.length);
      if (editable(resource)) return resource;
    }
  }
}
// Resolve the same library kinds for flat packs and BP/RP subdirectories.
// In particular, a manifest or an atlas is never a direct deletion target.
export function deleteTarget(resource:string) {
  if (!projectPath(resource) || resource.length>256) return false;
  const kind=classify(resource,{bp:'BP/',rp:'RP/'});
  return !!kind && kind!=='appearance' && plugin(kind).pack?.toUpperCase()===resource.slice(0,2);
}
export function movePair(from:string,to:string) {
  const roots={bp:'BP/',rp:'RP/'};
  const kind=classify(from,roots);
  return from.toLowerCase()!==to.toLowerCase() && from.slice(0,3)===to.slice(0,3) &&
    deleteTarget(from) && deleteTarget(to) && kind===classify(to,roots) &&
    (!isNative(kind) || !profile(kind).file) &&
    from.slice(from.lastIndexOf('.'))===to.slice(to.lastIndexOf('.'));
}
export const batchTools=['artwork_animate','artwork_import','artwork_bind','artwork_sync','content_create','script_create','script_configure','translation_edit','texture_register','resource_organize','resource_move','subpack_copy'];
export function batchTarget(tool:string,resource:string) {
  if (!projectPath(resource)) return false;
  const loc=subpackLocation(resource,{rp:'RP/'});
  if (tool==='subpack_copy') return !!loc && !loc.unsafe && overrideSource(loc.relative);
  if (loc) return false;
  if (tool==='resource_move') return deleteTarget(resource);
  if (tool==='texture_register') return /^RP\/textures\/(item|terrain)_texture\.json$/.test(resource);
  if (tool==='translation_edit') return /^(BP|RP)\/texts\/(?:[a-z]{2,3}_[A-Z]{2}\.lang|languages\.json)$/.test(resource);
  if (tool==='script_configure') return resource==='BP/manifest.json';
  if (!editable(resource)) return false;
  const script=resource.startsWith('BP/scripts/');
  return tool==='script_create' ? script : tool==='content_create' && !script;
}
