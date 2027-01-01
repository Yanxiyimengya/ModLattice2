import { t } from '../../../electron/i18n';
import { containers, brewingPotions } from '../../../electron/platforms/bedrock/recipes/presets';

export const potionDragType = 'application/x-modlattice-potion-type';

export function potionLabel(id:string) {
  if (!id) return t('recipe.empty');
  id = id.toLowerCase();
  if (containers.includes(id)) return t(id === containers[0] ? 'recipe.bottle' : id === containers[1] ? 'recipe.splash' : 'recipe.lingering');
  if (!brewingPotions.includes(id)) return id.split(':').at(-1) || '—';
  const effect = id.split(':').at(-1)!.replace(/^(long|strong)_/,'');
  const name = t(('recipe.potions.'+effect) as 'recipe.potions.water');
  if (id.includes(':long_')) return t('recipe.brewLong',{name});
  if (id.includes(':strong_')) return t('recipe.brewStrong',{name});
  return name;
}
