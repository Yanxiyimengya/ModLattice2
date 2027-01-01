import { t } from '../../../i18n';
import { nativeKinds, profile, type NativeKind } from '../native/registry';
import { context, platformIssue, type TargetLike } from './target';
import { capability } from './bedrock';

// Shared by the native index, creation commands, inspector and export checks.
export type Section = 'content' | 'assets' | 'world';
export type Content = 'item' | 'block' | 'entity' | 'recipe' | 'trade' | 'loot' | 'script' | 'particle' | NativeKind;
export type ControllerKind = 'controller' | 'behaviorController';
export type MotionKind = 'animation' | 'behaviorAnimation' | ControllerKind;
export const isController = (kind?: string): kind is ControllerKind => kind === 'controller' || kind === 'behaviorController';
export const isMotion = (kind?: string): kind is MotionKind => isController(kind) || kind === 'animation' || kind === 'behaviorAnimation';
export type Asset = 'texture' | 'model' | MotionKind | 'audio';
export type Kind = Content | Asset | 'appearance' | 'config' | 'map' | 'packs';
export const hasGameName = (kind: Kind) => kind === 'item' || kind === 'block' || kind === 'entity';
export interface Extension {
  kind: Kind;
  label: string;
  section: Section;
  pack?: 'bp' | 'rp';
  directory: string;
  create?: Content | MotionKind | 'model';
  import?: Asset | 'script' | 'trade' | 'entity';
  inspector?: 'item' | 'asset';
}

export const extensions: readonly Extension[] = [
  { kind: 'item', get label() { return t('kind.item'); }, section: 'content', pack: 'bp', directory: 'items', create: 'item', inspector: 'item' },
  { kind: 'block', get label() { return t('kind.block'); }, section: 'content', pack: 'bp', directory: 'blocks', create: 'block' },
  { kind: 'entity', get label() { return t('kind.entity'); }, section: 'content', pack: 'bp', directory: 'entities', create: 'entity', import:'entity' },
  { kind: 'loot', get label() { return t('kind.loot'); }, section: 'content', pack: 'bp', directory: 'loot_tables', create: 'loot' },
  { kind: 'trade', get label() { return t('kind.trade'); }, section: 'content', pack: 'bp', directory: 'trading', create: 'trade', import:'trade' },
  { kind: 'recipe', get label() { return t('kind.recipe'); }, section: 'content', pack: 'bp', directory: 'recipes', create: 'recipe' },
  { kind: 'script', get label() { return t('kind.script'); }, section: 'content', pack: 'bp', directory: 'scripts', create: 'script', import: 'script' },
  { kind: 'texture', get label() { return t('kind.texture'); }, section: 'assets', pack: 'rp', directory: 'textures', import: 'texture', inspector: 'asset' },
  { kind: 'model', get label() { return t('kind.model'); }, section: 'assets', pack: 'rp', directory: 'models', create: 'model', import: 'model', inspector: 'asset' },
  { kind: 'audio', get label() { return t('kind.audio'); }, section: 'assets', pack: 'rp', directory: 'sounds', import: 'audio', inspector: 'asset' },
  { kind: 'animation', get label() { return t('kind.animation'); }, section: 'assets', pack: 'rp', directory: 'animations', create: 'animation', import: 'animation', inspector: 'asset' },
  { kind: 'controller', get label() { return t('kind.controller'); }, section: 'assets', pack: 'rp', directory: 'animation_controllers', create: 'controller', import: 'controller', inspector: 'asset' },
  { kind: 'behaviorController', get label() { return t('kind.behaviorController'); }, section: 'content', pack: 'bp', directory: 'animation_controllers', create: 'behaviorController', import: 'behaviorController', inspector: 'asset' },
  { kind: 'behaviorAnimation', get label() { return t('kind.behaviorAnimation'); }, section: 'content', pack: 'bp', directory: 'animations', create: 'behaviorAnimation', import: 'behaviorAnimation', inspector: 'asset' },
  { kind: 'particle', get label() { return t('kind.particle'); }, section: 'content', pack: 'rp', directory: 'particles', create: 'particle' },
  ...nativeKinds.map((kind):Extension=>{
    const {pack,directory}=profile(kind);
    return {kind, get label(){return t(`kind.${kind}`);}, pack,directory,section:pack==='bp'?'content':'assets',create:kind};
  }),
  { kind: 'appearance', get label() { return t('kind.appearance'); }, section: 'assets', pack: 'rp', directory: '' },
  { kind: 'config', get label() { return t('kind.config'); }, section: 'world', directory: '' },
  { kind: 'map', get label() { return t('kind.map'); }, section: 'world', directory: '' },
  { kind: 'packs', get label() { return t('kind.packs'); }, section: 'world', directory: '' },
];
export const plugin = (kind: Kind) => extensions.find(e => e.kind === kind)!;
export interface Roots { bp?: string; rp?: string; world?: boolean }
export function panels(roots: Roots): Section[] {
  const result: Section[] = [];
  if (roots.bp !== undefined || roots.rp !== undefined) result.push('content');
  if (roots.rp !== undefined) result.push('assets');
  if (roots.world) result.push('world');
  return result;
}

// The tree also shows existing files when creation is disabled. Only the adapter knows pack layout.
export function resourceTypes(target:TargetLike, roots:Roots, section:Section) {
  if (platformIssue(context(target))) return [];
  return extensions.filter(e => e.section===section && e.kind!=='appearance' && (!e.pack || roots[e.pack]!==undefined));
}
export function resourceDecision(input:TargetLike, kind:Kind) {
  return capability(context(input),'resource.'+kind);
}
