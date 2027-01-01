import {versionNumber,type Context} from '../compatibility/target';

// Shared with the native property tree. Keep the four original options for old files.
export const methods = ['opaque', 'alpha_test', 'blend', 'double_sided'] as const;
const modern=[...methods,'alpha_test_single_sided','alpha_test_to_opaque','alpha_test_single_sided_to_opaque','blend_to_opaque'];
export const modernMaterial=(ctx:Context)=>Math.min(versionNumber(ctx.version),versionNumber(ctx.format))>=versionNumber('1.26.20');
export function validAmbient(ctx:Context,v:unknown){
  return typeof v==='boolean'?!modernMaterial(ctx):typeof v==='number'&&v>=0&&v<=10;
}
export const renderMethods=(ctx?:Context):readonly string[]=>ctx&&modernMaterial(ctx)?modern:methods;
export const tintMethods=['none','default_foliage','birch_foliage','evergreen_foliage','dry_foliage','grass','water'];
export function maskedTintAllowed(m:Record<string,unknown>){
  return m.alpha_masked_tint!==true||((m.render_method??'opaque')==='opaque'&&
    typeof m.tint_method==='string'&&m.tint_method!=='none'&&tintMethods.includes(m.tint_method));
}
