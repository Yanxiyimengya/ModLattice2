import type { ToolDomain } from '../../../../agent/core/domain';
import type { NativeServices, ProjectSession } from '../ports';
import type { Authority, Grants } from '../../../../agent/core/authority';
import type { Identity, Permission, Reviewer } from '../../../../agent/core/protocol';
import type { InputFile } from '../contract';

type Catalog = Awaited<ReturnType<NativeServices['agentIndex']>>;
interface ProjectAccess {
  project: ProjectSession;
  catalog: Catalog;
  permission: Permission;
  workspace: boolean;
  goal: string;
  active: string;
  undo?: string;
  files?: InputFile[];
  externalAssets?: boolean;
  projectItem?: (target:string)=>boolean;
}
export interface SessionAccess {
  native: boolean;
  authoring: boolean;
  write: boolean;
  createItem: boolean;
  importTexture: boolean;
  importPackages: readonly {id:number;hash:string}[];
  authority(identity:Identity, grants:Omit<Grants,'project'|'localTools'|'permission'>,
            reviewer:Reviewer, generation:string):Authority;
}

/** Trusted desktop composition. A model or renderer cannot select this policy. */
export interface EditorPolicy {
  readonly domain: ToolDomain;
  packageCommand(goal:string):boolean;
  nativeMutation(name:string):boolean;
  projectItems(catalog:Catalog):boolean;
  authorize(request:ProjectAccess):SessionAccess;
}
