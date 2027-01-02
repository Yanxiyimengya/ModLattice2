import type { Text } from '../i18n';
import type { Dimensions } from '../texture';

export const artworkSlots=['texture','model','animation'] as const;
export type ArtworkSlot=typeof artworkSlots[number];
export type ArtworkOrigin={asset:string;slot:ArtworkSlot;revision:number;hash:string};
export interface ArtworkUpdate {
  files:{path:string;origin:ArtworkOrigin}[];
  binding?:{path:string;links:Partial<Record<ArtworkSlot,string>>;clearAnimation?:boolean;motionConfig?:string};
}

/** Common project fields. Platform settings are added at a typed adapter boundary. */
export interface ProjectSettings {
  /** Default for newly authored resources, independent of the storage adapter. */
  defaultScope?:'common'|'bedrock'|'java';
  platform?: string;
  version: string;
  name: string;
  kind: string;
  image?: string;
  type: string;
  namespace?: string;
}

export interface ProjectInfo extends ProjectSettings {
  generatedPacks?:boolean;
  path: string;
  metadataHash: string | null;
  metadataError?: Text;
  metadataWarning?: Text;
}

export interface RecentProject extends ProjectInfo {
  lastUsed: string;
  favorite: boolean;
}

export interface ProjectSession<Item extends RecentProject=RecentProject> {
  id: string;
  project: Item;
}

export type ProjectHistoryAction = 'status' | 'undo' | 'redo' | 'refresh';
export interface ProjectHistory<Info extends ProjectInfo=ProjectInfo> {
  canUndo: boolean;
  canRedo: boolean;
  revision: number;
  project: Info;
}
export type ProjectBuildRequest =
  | { type: 'list' | 'clear' }
  | { type: 'select'; profile: string }
  | { type: 'runtimeProfile'; profile?: string; revision: number; generation: number }
  | { type: 'build' | 'rebuild'; profile?: string };
export interface ProjectBuild {
  active: string;
  runtime?: { profile: string; automatic: boolean; generation: number };
  revision: number;
  profiles: { id: string; platform: string; version: string; mode: 'debug' | 'release'; supported: boolean }[];
  stats?: { hits: number; discarded: number; rebuilt: number };
  cleared?: number;
}

export interface Resource {
  path: string;
  folder: boolean;
  virtualPath?:string;
  resourceId?:string;
  fileId?:string;
}

export interface DiskFile {
  content: string;
  kind: 'text' | 'png' | 'audio';
  dimensions?: Dimensions;
  sourceChannels?: number;
  hash: string;
  bytes: number;
}

export type SaveResult = { status: 'saved'; hash: string; bytes: number; content?: string } | { status: 'changed' };
export interface ProjectChange { session: string; paths: string[]; refresh: boolean; revision?: number; removed?: string[] }

export interface RecentOperations<Item extends RecentProject=RecentProject> {
  recentProjects(): Promise<Item[]>;
  changeRecent(path: string, action: 'favorite' | 'unfavorite'): Promise<void>;
  removeRecent(paths: string[]): Promise<void>;
}
