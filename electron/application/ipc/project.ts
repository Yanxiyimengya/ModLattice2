import { hash, integer, optional, shape, tagged, text, type Rule } from './guard';

const label=text(255,1);
export const selection = shape({hash,choice:integer(0,30000)});
export const profileRequest = tagged('type',{
  runtimeProfile:{profile:optional(label),revision:integer(),generation:integer()},
  list:{}, clear:{}, select:{profile:label}, build:{profile:optional(label)}, rebuild:{profile:optional(label)},
});

export type ProjectRules=Readonly<Record<
  'binding'|'content'|'imported'|'assetBatch'|'languagePack'|'moveBaseline'|'moves'|'organize'|'original'|
  'output'|'query'|'scope'|'settings'|'translation' ,Rule>>;
