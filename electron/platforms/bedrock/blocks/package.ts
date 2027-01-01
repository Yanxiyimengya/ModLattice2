import { documentJson, object } from '../bedrock';
import { failure, msg } from '../../../i18n';
import { pngSize, validDimensions } from '../../../texture';
import { readTga } from '../native/tga';
import { blockModel, diagnoseBlock, type BlockModel, type Resources } from './diagnostics';
import { modelInfo, terrainFiles } from './materials';
import { blockKey } from './state';
import type { PackWarnings } from '../compatibility/report';
import {atlasImages} from '../compatibility/catalogKeys';
import type {TargetLike} from '../compatibility/target';

type Files = Record<string, Uint8Array>;
const json = (bytes: Uint8Array,path='') => documentJson(path,new TextDecoder('utf-8', { fatal: true }).decode(bytes));

// Resolve against the *packaged* byte snapshot. Do not depend on a UI index
// or a running language server for command-line/headless exports.
function packResources(files: Files,target:TargetLike, prefix = ''): Resources {
  const images=atlasImages(target,p=>Object.hasOwn(files,p));
  const atlas = files['textures/terrain_texture.json'];
  const doc = atlas && json(atlas,'textures/terrain_texture.json');
  if (doc && (!object(doc.texture_data) || (doc.texture_name && doc.texture_name !== 'atlas.terrain')))
    throw failure('errors.file', { path: 'textures/terrain_texture.json', reason: msg('errors.noAtlasData') });
  const models = new Map<string, BlockModel[]>();
  for (const path of Object.keys(files)) if (/^models\/.*\.json$/i.test(path)) {
    const data = json(files[path]), list = data?.['minecraft:geometry'];
    if (Array.isArray(list)) for (const g of list) {
      const id = g?.description?.identifier;
      if (id) models.set(id, [...(models.get(id) ?? []), blockModel(modelInfo(g, data.format_version), prefix + path, prefix)]);
    }
  }
  return {
    geometry: id => models.get(id) ?? [],
    texture(name) {
      if (!Object.hasOwn(doc?.texture_data ?? {},name)) return name.startsWith('ml_block_') ? 'missing' : 'external';
      const choices = terrainFiles(doc.texture_data[name],images.has);
      if (!choices.length) return 'missing';
      for (const file of choices) {
        if (!file) continue;
        if (!Object.hasOwn(files,file)) {
          if (images.stock.has(file)) continue;
          return 'missing';
        }
        try {
          if (/\.tga$/i.test(file)) readTga(files[file]);
          else if (!validDimensions(pngSize(files[file]))) return 'missing';
        }
        catch { return 'missing'; }
      }
      return choices.includes(undefined) ? 'external' : 'ok';
    },
  };
}
export function validateBlocks(bp: Files, rp: Files | undefined, target: import('../compatibility/target').TargetLike,
  output?:{warnings:PackWarnings;bp:string;rp?:string}) {
  const review = output?.warnings.review ? output : undefined;
  const blocks = Object.keys(bp).filter(path => /^blocks\/.*\.json$/i.test(path));
  if (!blocks.length) return;
  let index:Resources|undefined;
  try {index=rp && packResources(rp,target,output?.rp);}
  catch (error) {
    if (!review) throw error;
    review.warnings.capture((review.rp??'')+'textures/terrain_texture.json',error,'block');
  }
  const ids = new Set<string>();
  for (const path of blocks) {
    const doc = json(bp[path]);
    const id = doc?.[blockKey]?.description?.identifier;
    if (ids.has(id)) {
      if (!review) throw failure('errors.file', { path, reason: msg('errors.duplicateId', { id }) });
      review.warnings.block({path:review.bp+path,field:[blockKey,'description','identifier'],code:'block',message:msg('errors.duplicateId',{id})});
    }
    ids.add(id);
    const findings = diagnoseBlock(doc, target, index);
    if (output) for (const issue of findings) if (issue.message.key === 'blocks.modelAtRoot') {
      output.warnings.add({ path: output.bp + path, field: issue.keys, code: 'block.modelPath', message: issue.message });
    }
    const problems = findings.filter(issue=>issue.level==='error');
    if (review) {
      for (const issue of problems) review.warnings.block({path:review.bp+path,field:issue.keys,code:'block',message:issue.message});
      continue;
    }
    const issues = problems.map(issue => msg('errors.file', { path: issue.keys.join('.'), reason: issue.message }));
    if (issues.length) throw failure('errors.file', { path, reason: msg('errors.multiple', { issues }) });
  }
}
