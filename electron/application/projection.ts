import type { Input } from '../runtime/protocol';
import type { ProjectInfo } from './contracts';

/** The host authorizes file names and resolves them relative to the registered projection. */
export interface Change<Bytes extends Uint8Array=Uint8Array> {
  file: string;
  hash: string | null;
  data: Bytes | null;
}
export interface Relocation { from: string; to: string }

export interface Projection {
  readonly root: string;
  readonly source: string;
  readonly projectId?: string;
  submit(changes: readonly Change[], moves?: readonly Relocation[]): Promise<void>;
  verify(): Promise<void>;
  stage<T>(purpose: 'runtime' | 'publish', consume: (info: ProjectInfo, inputs: Input[]) => Promise<T>, inputs?: Input[]): Promise<T>;
}

export interface SavePermit {
  root: string; revision: number; path: string; before: string; after: string;
  expires: number; preview?: boolean; signal?: AbortSignal;
}
export type ApprovedSave = <T>(permit:SavePermit, task:()=>Promise<T>)=>Promise<T>;
