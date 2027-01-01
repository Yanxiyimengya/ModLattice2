import type { Entry, Roots } from '../bedrock';
import type { IdentifierChange, Move } from '../references/move';
import type { ResourceSave } from '../references/textures';

export interface MovePlan {
  identifiers:IdentifierChange[];
  roots:Roots;
  selected:Entry[];
  moves:Pick<Move,'path'|'destination'>[];
  files:ResourceSave['files'];
  dynamicCount:number;
  baseline:string;
}
export interface DeletionPlan {
  roots: Roots;
  selected: Entry[];
  files: ResourceSave['files'];
  baseline: string;
  dynamicCount: number;
  manualMappings: {path:string;key:string}[];
}
