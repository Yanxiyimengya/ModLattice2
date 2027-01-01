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
