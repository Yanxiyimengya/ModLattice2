import { t, diagnostic } from '../../electron/i18n';
import { projectType, projectTypes, unspecifiedVersion } from '../../electron/platforms/bedrock/projectTypes';
import { versions } from '../../electron/platforms/bedrock/bedrock';
import { recentId as historyKey, type ProjectInfo, type ProjectSettings, type RecentProject } from '../../electron/api';

export const presets = [
  'island', 'tree', 'ice', 'desert', 'taiga', 'ocean', 'mushroom',
  'lava', 'crystal', 'ore', 'bamboo', 'sunflower', 'mountain', 'chorus',
  'craftingTable', 'furnace', 'chest', 'bookshelf', 'lantern', 'jukebox', 'anvil',
  'tower', 'village', 'campfire', 'beacon', 'enchantingTable', 'portal', 'enderChest',
  'engine', 'redstoneTorch', 'piston', 'tnt', 'observer', 'commandBlock', 'minecart',
  'pickaxe', 'sword', 'shield', 'compass', 'map', 'book', 'potion',
  'apple', 'melon', 'carrot', 'cake', 'pumpkin', 'bee', 'slime',
  'pig', 'fox', 'panda', 'axolotl', 'cat', 'creeper', 'enderman',
] as const;
export type ProjectKind = typeof presets[number];
export type Layout = 'list' | 'grid';
export const actionNames = { get create() { return t('project.create'); }, get open() { return t('commands.open'); }, get import() { return t('commands.import'); } };
export type Action = keyof typeof actionNames;
export type ProjectAction = 'open' | 'edit' | 'favorite' | 'reveal';
export { versions };
export const templates = ['addon', 'resource', 'behavior', 'world'] as const;
export function typeLabel(value: string) {
  const id = projectType(value);
  return id ? t(`project.type.${id}`) : value;
}
export const versionLabel = (value: string) => value === unspecifiedVersion ? t('common.unspecified') : value;

export function projectDetails(project: ProjectInfo) {
  const scope = project.defaultScope ?? (project.platform === 'java' ? 'java' : 'bedrock');
  const type = projectType(project.type) === 'addon' ? t('project.mod') : typeLabel(project.type);
  return [t(`studio.scope.${scope}`), type, scope === 'java' ? project.namespace : versionLabel(project.version)]
    .filter(Boolean).join('  ·  ');
}

export interface Project extends RecentProject {
  kind: ProjectKind;
}

export function newProject(path: string, name: string): Project {
  return {
    path, name, kind: 'island', lastUsed: '', favorite: false, metadataHash: null,
    namespace: 'studio', platform:'bedrock', defaultScope:'common', experiments:{}, version: versions[0], type: projectTypes.addon,
  };
}

export function displayProject(info: ProjectInfo, previous?: Project): Project {
  return {
    lastUsed: previous?.lastUsed ?? '', favorite: previous?.favorite ?? false, ...info,
    kind: presets.includes(info.kind as ProjectKind) ? info.kind as ProjectKind : 'island',
  };
}

export function settings({ name, kind, image, type, version, namespace, platform, defaultScope, experiments }: Project): ProjectSettings {
  return { name, kind, image, type, version, namespace, platform, defaultScope, experiments: experiments && { ...experiments } };
}

export const errorMessage = diagnostic;

export function displayDate(value: string) {
  return value.slice(0, 16).replace('T', '  ').replaceAll('-', '/');
}

export function recentId(folder: string) {
  return historyKey(folder, window.desktop.pathStyle);
}

export function samePath(a: string, b: string) {
  return recentId(a) === recentId(b);
}
