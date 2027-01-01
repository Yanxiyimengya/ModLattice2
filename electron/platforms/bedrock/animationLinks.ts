import { object, patch } from './bedrock';
import { failure } from '../../i18n';
import { findNodeAtLocation, parseTree } from 'jsonc-parser';

export type AnimationTrigger = 'reference' | 'always' | 'first' | 'third';
export interface AnimationLink {
  alias: string;
  previous?: string;
  clip: string | null;
  trigger: AnimationTrigger;
}

const conditions = { first: 'context.is_first_person == 1.0', third: 'context.is_first_person == 0.0' };
export const validAlias = (value: string) => /^[a-z][a-z0-9_]{0,63}$/.test(value);

/** Only expose trigger forms we can round-trip without losing custom Molang or shared entries. */
export function animationTrigger(desc: Record<string, unknown>, alias: string) {
  const custom = { trigger: 'custom' as const, index: -1 };
  if (desc.scripts !== undefined && !object(desc.scripts)) return custom;
  const animate = desc.scripts?.animate;
  if (animate !== undefined && !Array.isArray(animate)) return custom;
  let trigger: AnimationTrigger = 'reference';
  let index = -1;
  for (const [i, row] of (animate ?? []).entries()) {
    if (row !== alias && !(object(row) && Object.hasOwn(row, alias))) continue;
    if (index !== -1) return custom;
    index = i;
    if (row === alias) trigger = 'always';
    else if (Object.keys(row).length !== 1) return custom;
    else if (row[alias] === conditions.first) trigger = 'first';
    else if (row[alias] === conditions.third) trigger = 'third';
    else return custom;
  }
  return { trigger, index };
}

export function patchAnimationLink(text: string, desc: Record<string, unknown>, link: AnimationLink) {
  const { alias, previous, clip, trigger } = link;
  if (typeof alias !== 'string' || !validAlias(alias) || !['reference', 'always', 'first', 'third'].includes(trigger)) {
    throw failure('assets.invalidAlias');
  }
  const keys = ['minecraft:attachable', 'description'];
  const refs = desc.animations;
  if (refs !== undefined && !object(refs)) throw failure('assets.customTrigger');
  const old = refs && Object.hasOwn(refs, alias) ? refs[alias] : undefined;
  if (old !== previous || (old === undefined && !clip)) throw failure('assets.aliasTaken');
  const active = animationTrigger(desc, alias);
  if (active.trigger === 'custom' || (old === undefined && active.index !== -1) ||
      (old !== undefined && (typeof old !== 'string' || !/^(?:controller\.)?animation\./.test(old)))) {
    throw failure('assets.customTrigger');
  }
  // Patch only the alias and its unique trigger. Never reserialize unrelated entries or scripts.
  const removeLast = clip === null && Object.keys(refs ?? {}).length === 1;
  const result = patch(text, [...keys, 'animations', ...(removeLast ? [] : [alias])], clip ?? undefined);
  const scripts = object(desc.scripts) ? desc.scripts : {};
  const rows = Array.isArray(scripts.animate) ? scripts.animate : undefined;
  const script = [...keys, 'scripts'];
  const animate = [...script, 'animate'];
  if (!clip || trigger === 'reference') {
    if (active.index === -1) return result;
    if (rows?.length === 1) {
      return patch(result, Object.keys(scripts).length === 1 ? script : animate, undefined);
    }
    return patch(result, [...animate, active.index], undefined);
  }
  if (active.trigger === trigger) return result;
  const row = trigger === 'always' ? alias : { [alias]: conditions[trigger] };
  if (active.index >= 0) {
    // Switching a string to an object (or back) is intentional. Keep the exact order of the stack.
    const tree = parseTree(result.replace(/^\uFEFF/, ' '));
    const node = tree && findNodeAtLocation(tree, [...animate, active.index]);
    if (!node) throw failure('assets.customTrigger');
    return result.slice(0, node.offset) + JSON.stringify(row) + result.slice(node.offset + node.length);
  }
  if (!rows) return patch(result, animate, [row]);
  return patch(result, [...animate, rows.length], row);
}
