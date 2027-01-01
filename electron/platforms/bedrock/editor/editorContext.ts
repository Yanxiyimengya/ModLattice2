import type { ProjectInfo } from '../../../api';
import type { Change } from '../../../changes';
import type { LanguageHistory } from '../native/languageSync';
import type { ReferenceIndex } from '../references';
import type { TextureBindings } from '../references/atlas';
import type { ResourceSave } from '../references/textures';
import type { NativeProject } from '../../../application/nativeProject';

// The queue and its current services belong to a single workspace. Getters
// always follow the latest profile and are resolved inside that queue.
export interface EditorContext {
  serialized<T>(operation:()=>Promise<T>):Promise<T>;
  root(id:string):string;
  requireWorkbench(id:string):string;
  project(id:string,editor?:boolean):Promise<ProjectInfo>;
  companionFiles(info:ProjectInfo,changes:Change[]):ResourceSave['files'];
  invalidate(relative?:string):void;
  readonly owner:NativeProject|undefined;
  readonly references:ReferenceIndex;
  readonly bindings:TextureBindings;
  readonly languageHistory:LanguageHistory;
  readonly epoch:number;
  readonly watching:boolean;
}
