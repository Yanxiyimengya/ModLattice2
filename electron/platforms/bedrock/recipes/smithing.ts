import { ruleFor } from '../compatibility/bedrock';
import { versionNumber } from '../compatibility/target';
import { msg, type SimpleKey } from '../../../i18n';
import type { Slot } from './model';
import type { RecipeType } from './presets';

export interface SmithingRule {
  tag: string;
  label: SimpleKey;
  example: string;
  vanilla: (name: string) => boolean;
  fixed?: boolean;
}

const trimMaterials = new Set(['amethyst_shard','copper_ingot','diamond','emerald','gold_ingot','iron_ingot',
  'lapis_lazuli','netherite_ingot','quartz','redstone','resin_brick']);

// Evaluate against the target engine. Vanilla recipe files can use older
// format versions even for items introduced in the current release.
export function smithingRule(type: RecipeType, role: Slot['role'], target: number): SmithingRule | undefined {
  if (type === 'smithing_transform') {
    if (role === 'template') return {
      tag:'minecraft:transform_templates', label:'recipe.upgradeTemplate', example:'minecraft:netherite_upgrade_smithing_template',
      vanilla:name => name === 'netherite_upgrade_smithing_template',
    };
    if (role === 'base') return {
      tag:'minecraft:transformable_items', label:'recipe.upgradeBase', example:'minecraft:diamond_sword',
      vanilla:name => /^diamond_(axe|boots|chestplate|helmet|hoe|leggings|pickaxe|shovel|sword)$/.test(name) ||
        target >= versionNumber(ruleFor('smithing.mounts')!.game) && /^diamond_(horse_armor|nautilus_armor|spear)$/.test(name),
    };
    if (role === 'addition') {
      const fixed = target < versionNumber(ruleFor('smithing.tagged_addition')!.game);
      return { tag:'minecraft:transform_materials', label:fixed ? 'recipe.netherite' : 'recipe.upgradeMaterial',
        example:'minecraft:netherite_ingot', fixed, vanilla:name => name === 'netherite_ingot' };
    }
  }
  if (type === 'smithing_trim') {
    if (role === 'template') return {
      tag:'minecraft:trim_templates', label:'recipe.trimTemplate', example:'minecraft:coast_armor_trim_smithing_template',
      vanilla:name => name.endsWith('_armor_trim_smithing_template'),
    };
    if (role === 'base') return {
      tag:'minecraft:trimmable_armors', label:'recipe.trimBase', example:'minecraft:diamond_chestplate',
      vanilla:name => name === 'turtle_helmet' ||
        /^(leather|chainmail|iron|golden|diamond|netherite|copper)_(helmet|chestplate|leggings|boots)$/.test(name),
    };
    if (role === 'addition') return {
      tag:'minecraft:trim_materials', label:'recipe.trimMaterial', example:'minecraft:amethyst_shard',
      vanilla:name => trimMaterials.has(name),
    };
  }
}

// undefined means no membership data (e.g. a pack outside the current
// profile). Preserve those references without claiming they are invalid.
export function acceptsSmithing(rule: SmithingRule, id: string, tags?: readonly string[]): boolean | undefined {
  const full = id.includes(':') ? id : 'minecraft:' + id;
  if (rule.fixed) return full === rule.example;
  if (tags) return tags.includes(rule.tag);
  if (full.startsWith('minecraft:')) return rule.vanilla(full.slice(10));
}

// Trim recipes can use narrower tags supplied by other packs. Only the
// three disjoint vanilla trim groups are known to be slot-specific.
export function acceptsTrimTag(rule: SmithingRule, tag: string) {
  return tag === rule.tag || !['minecraft:trim_templates','minecraft:trimmable_armors','minecraft:trim_materials'].includes(tag);
}

export function smithingHint(rule: SmithingRule) {
  return rule.fixed ? msg('recipe.fixedMaterial',{item:msg(rule.label)}) :
    msg('recipe.taggedMaterial',{item:msg(rule.label),tag:rule.tag});
}
