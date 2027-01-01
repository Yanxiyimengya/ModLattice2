import { array as list, isObject as obj } from '../../../serialization/values';
export { obj, list };
import { msg, type Message } from '../../../i18n';
import type { Finding } from '../compatibility/inspect';
import { capability } from '../compatibility/bedrock';
import type { Context } from '../compatibility/target';
import type { Field } from '../references/graph';

export const word=(v:unknown):v is string=>typeof v==='string' && !!v.trim();
export const integer=(v:unknown):v is number=>Number.isInteger(v);
export const int32=(n:unknown):n is number=>typeof n==='number' && Number.isInteger(n) && n>=-2147483648 && n<=2147483647;
export const finiteFloat=(n:unknown):n is number=>typeof n==='number' && Number.isFinite(n) && Number.isFinite(Math.fround(n));
export const expression=(v:unknown)=>Number.isFinite(v) || word(v);
export const id=(v:unknown)=>word(v) && !/[\s\\\x00-\x1f]/.test(v) && !v.startsWith(':') && !v.endsWith(':');
export const block=(v:unknown)=>id(v) || obj(v) && id(v.name) && (v.states===undefined || obj(v.states));
export const namespaced=(v:unknown):v is string=>word(v) && /^[a-z0-9_.-]+:[a-z0-9_.-]+$/.test(v);

export class Check {
  readonly findings:Finding[]=[];
  constructor(readonly target:Context){}
  add(path:Field,message:Message,warning=false,code:Finding['code']='native') {
    // Bound reports from large generated catalogs without hiding the first hard error.
    if (this.findings.length>=100 && (warning || this.findings.some(f=>f.level==='error'))) return;
    this.findings.push({path,message,level:warning?'warning':'error',code});
  }
  require(at:Field,key:string,value:unknown,valid:(v:unknown)=>boolean=word) {
    if (!valid(value)) this.add([...at,key],msg('native.missing',{field:key}));
  }
  array(at:Field,value:unknown,empty=false) {
    if (!Array.isArray(value) || !empty && !value.length) this.add(at,msg('native.nonempty'));
    return list(value);
  }
  range(at:Field,value:unknown,min:number,max:number,whole=false) {
    if (typeof value!=='number' || !Number.isFinite(value) || whole && !integer(value) || value<min || value>max)
      this.add(at,msg('native.range',{min,max}));
  }
  one(at:Field,value:unknown,options:readonly string[]) {
    if (typeof value!=='string' || !options.includes(value)) this.add(at,msg('native.expected',{type:options.join(' / ')}));
  }
  gate(at:Field,key:string,file=false) {
    const decision=capability(file?this.target:{...this.target,format:undefined},key);
    // The document already points to the bad format_version. Keep distinct
    // per-field game, experiment and minimum format decisions.
    const reason=decision.reason?.key;
    if (file && (reason==='errors.format'||reason==='errors.noFormat') &&
        this.findings.some(f=>f.code==='format' && f.path[0]==='format_version' && f.message.key===reason)) return;
    if (decision.reason) this.add(at,decision.reason,decision.allowed || decision.status==='unknown',
      decision.status==='experimental'?'experiment':decision.status==='unknown'?'unverified':'component-version');
  }
}
