import type { GameLine as Line } from '../../../runtime/protocol';
export type { SourceLink } from '../../../runtime/protocol';

export const developmentFolders = { BP: 'development_behavior_packs', RP: 'development_resource_packs' } as const;

export interface Target {
  key: string;
  edition: 'retail' | 'preview';
  layout: 'GDK' | 'UWP';
  family: string;
  version: string;
  packs: string;
  worlds: string;
  logs: string;
  direct: boolean;
  running: boolean;
}
export interface TestWorld { terrain?: 'normal' | 'flat'; id: string; name: string; target: string }
export type LaunchMethod = 'load' | 'connect' | 'manual';
export interface Profile {
  stopPolicy?: import('../../../runtime/protocol').StopPolicy;
  method: LaunchMethod;
  world: string;
  worlds: TestWorld[];
  dependencies: string[];
}

export interface GameLine extends Line { file: string; discovered?: string }
