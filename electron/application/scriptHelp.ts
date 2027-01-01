// Plain data only. The reference is an SDK snapshot, independent of editable lesson text.
export type ReferenceTarget = { version:string; server?:string; ui?:string; beta?:boolean;
  extra?:{module_name:string;version:string}[] };
export type ApiMemberKind = 'type'|'method'|'property'|'event'|'enum'|'constant'|'component';
export type ApiEntry = {
  id:string; name:string; owner?:string; module:string; kind:ApiMemberKind;
  signature:string; base?:string; returns?:string; description?:string; example?:string;
  params?:{name:string;type:string;optional:boolean;description?:string}[];
  deprecated?:boolean; java:'mapped'|'unmapped'|'literal'|'context';
  writable?:boolean; fields?:string[]; cancel?:boolean; options?:string[]; maxArgs?:number;
};
export type ScriptReference = {server?:string;ui?:string;issues:import('../i18n').Message[];entries:ApiEntry[]};
export type Lesson = {id:string; text:string; hash:string; local:boolean};
export const lessonId=/^[a-z0-9][a-z0-9_-]{0,63}$/;
export const lessonLimit=128*1024;
export type ManualRequest = {locale:'zh-CN'|'en-US'} & (
  {action:'load'; stamp?:string} | {action:'folder'} | {action:'save'; id:string; text:string; expected:string|null}
);
export type ManualResult={stamp:string;lessons:Lesson[];skipped:string[]};
