import type { Entry } from '../../../electron/platforms/bedrock/bedrock';
import {geometryDependencies} from './legacyGeometry';
import { blockPlan, type BlockInput } from './resolve';
import type { usePreviews } from '../previews';

type Cache = ReturnType<typeof usePreviews>;
type Input = {
  session: string; resource: string; block?: BlockInput; model?: string; modelId?: string;
  material?: string; materialImage?:{hash:string}; materialMethod?: string; attachment?: string; iconPath?: string; png?: string; pngHash?: string;
};

// A snapshot can change without changing the scene. Only follow references
// used by the resolved visual components, including the active permutation.
export function previewSource(input: Input, cache: Cache | undefined, inventory: boolean, player: boolean,
    handheld: boolean, limb?: string) {
  const catalog = cache?.catalog.value;
  const files = new Set<string>();
  const key: unknown[] = [input.session,input.resource];
  const metadata = (row?: Entry) => row && [row.path,row.hash,row.issue,cache?.settingsKey(row.path)];
  if (input.block && catalog) {
    const plan = blockPlan(input.block,inventory,catalog);
    const slots = [...plan.materials].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0);
    for (const [,slot] of slots) if (slot.file) files.add(slot.file);
    key.push('block',plan.id,plan.rotatedDown,metadata(plan.model ?? undefined),geometryDependencies(catalog,plan.model?.path,plan.id),slots,plan.style.transform,plan.style.handTransforms,
      Object.entries(plan.style.visibility ?? {}).sort(),[...plan.notes]);
  } else if (input.model) {
    const entry = (path?: string) => path && metadata(catalog?.objects.find(o => o.path === path));
    key.push('model',input.model,input.modelId,entry(input.model),geometryDependencies(catalog,input.model,input.modelId),input.attachment,entry(input.attachment),
      input.material,input.materialImage?.hash,input.materialMethod,handheld,limb);
    if (input.material) files.add(input.material);
  } else if (input.png) {
    key.push('sprite',input.iconPath,input.pngHash || input.png,cache?.settingsKey(input.iconPath ?? input.resource),handheld,limb);
  } else key.push(player ? 'player' : 'empty');

  // A filesystem event is only a reason to re-check bytes. The texture digest,
  // not a refresh counter or the import record, decides whether to decode.
  const visual = JSON.stringify(key);
  const textures = [...files].sort();
  const token = JSON.stringify([visual,textures.map(file => cache?.stamp(file))]);
  return { visual, textures, token };
}
