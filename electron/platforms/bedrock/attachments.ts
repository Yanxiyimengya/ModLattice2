import { playerArmor } from './items/presets';
import { failure } from '../../i18n';
import { attachment, generatedPath } from './attachmentTemplate';
import { resourceDecision } from './compatibility/resources';
import { requireAllowed } from './compatibility/target';
import { assertCompatible, inspectNative } from './compatibility/inspect';
import type { ProjectInfo } from '../../api';
import { buildCatalog, readNative } from './catalog';
import { object, patch, pretty, validId } from './bedrock';
import { patchAnimationLink, type AnimationLink } from './animationLinks';
import { digest, encodeText, missing, projectFile, readBytes } from '../../files';
import { lstat } from 'node:fs/promises';
import { readTga } from './native/tga';
import { maxAssetBytes, pngSize, validDimensions } from '../../texture';
import { commit, conflict } from '../../changes';

export interface Binding {
  id: string;
  model?: string;
  texture?: string;
  expected: string | null;
  wearableSlot?: string;
  geometry?: string;
  animation?: AnimationLink & { hash?: string };
}
export async function updateAttachment(project: ProjectInfo, binding: Binding, index?: import('./references').ReferenceIndex) {
  const { id, model, texture, expected, geometry } = binding;
  requireAllowed(resourceDecision(project,'appearance'));
  const { objects, roots } = await (index?.catalog(project) ?? buildCatalog(project));
  const rp = roots.rp;
  if (rp === undefined || !validId(id) || objects.filter(o => o.kind === 'item' && o.id === id && !o.issue).length !== 1) {
    throw failure('errors.uniqueItem');
  }
  const matches = objects.filter(o => o.attachment?.items.includes(id));
  const matched = matches[0];
  if (matches.length > 1 || (matched && matched.attachment!.items.length !== 1)) throw failure('errors.shared');
  if ((matched?.hash ?? null) !== expected) throw conflict();
  const generated = generatedPath(rp, id);
  const path = matched?.path ?? generated;
  const previous = matched && await readNative(project.path, path);
  if (previous && previous.hash !== expected) throw conflict();
  const owned=!!(previous && matched?.generatedFor===id);
  if (previous) assertCompatible(inspectNative('appearance',previous.value,project));
  const root = project.path;
  if (binding.animation !== undefined) {
    const link = binding.animation;
    if (!previous || !object(link) || model !== undefined || texture !== undefined || geometry !== undefined) {
      throw failure('assets.attachFirst');
    }
    if (link.clip !== null) {
      const clip = link.clip;
      const sources = objects.filter(o => (o.kind === 'animation' || o.kind === 'controller') && (o.animations ?? o.controllers)?.includes(clip));
      if (!clip || typeof clip !== 'string' || !/^(?:controller\.)?animation\./.test(clip) || sources.length !== 1 || sources[0].issue) {
        throw failure('assets.animationMissing');
      }
      const source = await readNative(root, sources[0].path);
      if (source.hash !== link.hash) throw conflict();
      if (!object((sources[0].kind === 'controller' ? source.value.animation_controllers : source.value.animations)?.[clip])) throw failure('assets.animationMissing');
    }
    const desc = previous.value['minecraft:attachable'].description;
    const content = patchAnimationLink(previous.text, desc, link);
    await commit([{ file: await projectFile(root, path), data: encodeText(path, content), hash: expected }]);
    return path;
  }
  if (!model) {
    if (!previous || !owned) {
      throw failure('errors.customAttachable');
    }
    await commit([{ file: await projectFile(root,path), data: null, hash: expected }]);
    return path;
  }
  if (!geometry || !/^geometry\.[a-zA-Z0-9_.-]+$/.test(geometry)
    || objects.filter(o => o.kind === 'model' && o.geometry?.includes(geometry)).length !== 1
    || !objects.some(o => o.path === model && o.kind === 'model' && !o.issue && o.geometry?.filter(g => g === geometry).length === 1)) {
    throw failure('errors.uniqueModel');
  }
  if (!texture || !objects.some(o => o.path === texture && o.kind === 'texture')) throw failure('errors.chooseTexture');
  await checkTexture(root, texture);
  const material = texture.slice(rp.length,-4);
  const keys = ['minecraft:attachable','description'];
  // A newly-added wearable may be a draft. API callers without a draft use the native item.
  const item = objects.find(o => o.kind==='item' && o.id===id && !o.issue)!;
  const slot = binding.wearableSlot ?? (await readNative(root,item.path)).value['minecraft:item']?.components?.['minecraft:wearable']?.slot;
  const aliases=objects.find(o=>o.path===model)?.models?.[geometry]?.meshTextures??[];
  if (aliases.length>1) throw failure('native.meshMultiple');
  const alias=aliases[0];
  if (alias && (!/^[\w.-]{1,128}$/.test(alias) || ['enchanted','__proto__','constructor','prototype'].includes(alias)))
    throw failure('native.meshAlias');
  const template = attachment(id, geometry, material, !!playerArmor(slot),alias);
  let content = pretty(template);
  if (previous) {
    content = patch(previous.text, [...keys, 'geometry', 'default'], geometry);
    content = patch(content, [...keys, 'textures', 'default'], material);
    const old=previous.value['minecraft:attachable'].description.textures;
    if (owned) for (const name of Object.keys(old)) if (!['default','enchanted',alias].includes(name))
      content=patch(content,[...keys,'textures',name],undefined);
    if (alias && alias!=='default') {
      if (!owned && Object.hasOwn(old,alias) && old[alias]!==material) throw failure('errors.customAttachable');
      content=patch(content,[...keys,'textures',alias],material);
    }
    const desc = template['minecraft:attachable'].description;
    if (owned &&
        previous.value['minecraft:attachable'].description.materials.default !== desc.materials.default) {
      content = patch(content, [...keys, 'materials'], desc.materials);
      content = patch(content, [...keys, 'textures', 'enchanted'], desc.textures.enchanted);
      content = patch(content, [...keys, 'render_controllers'], desc.render_controllers);
    }
  }
  await commit([{ file: await projectFile(root,path,true), data: encodeText(path,content), hash: expected }]);
  return path;
}

export async function checkTexture(root: string, path: string) {
  if (!/\.(png|tga)$/i.test(path)) throw failure('errors.locateTexture');
  const file=await projectFile(root,path);
  const tga=/\.tga$/i.test(path);
  // New atlas and attachable bindings are extensionless. Refuse to promise
  // the selected file if another source would get the same identifier.
  const sibling=file.slice(0,-4)+(tga?'.png':'.tga');
  if (await lstat(sibling).catch(error=>{if (!missing(error)) throw error;})) throw failure('native.ambiguousTexture');
  const data = await readBytes(file, maxAssetBytes);
  if (tga) readTga(data);
  else if (!validDimensions(pngSize(data))) throw failure('errors.validPng');
  return digest(data);
}
