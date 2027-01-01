import { LocatedError } from '../../../diagnostics/issue';
import { diagnostic, failure, msg, type Message, type Text } from '../../../i18n';

export interface PackIssue {
  path:string;
  field:(string|number)[];
  code:string;
  message:Text;
  line?:number;
  column?:number;
  level?:'error'|'warning';
}
export const packageOutputs = ['auto','behavior','resource','addon','template','randomTemplate'] as const;
export type PackageOutput = typeof packageOutputs[number];
export type PackageRequest=PackageOutput|{output:'behavior'|'resource'|'addon';packId:string};
export const outputKind=(request:PackageRequest):PackageOutput=>typeof request==='string'?request:request?.output;
export interface PackagePart {
  role:'behavior'|'resource'|'world'|'template';
  packId?:string;
  files:number;
  bytes:number;
  version?:string;
  engine?:string;
  dependencies?:number;
  scripts?:number;
  compiled?:number;
  scriptApi?:string;
  storage?:number;
  opened?:string;
  embedded?:number;
  generated?:boolean;
  randomSeed?:boolean;
  omittedWorldFiles?:number;
  minimum?:string;
}
export interface PackReport {warnings:number;issues:PackIssue[];contents?:PackagePart[];basis?:string}
export interface PackCheck extends PackReport {target:string;extension:string;bytes:number;hash:string;errors:number}
type Finding={level:string;path:(string|number)[];line?:number;column?:number;code?:string;message:Text};

// A document validation still fails closed on every write path. A full-pack
// review can also present the other findings produced by that same check.
export class DocumentFailure extends LocatedError {
  constructor(detail:Message,readonly findings:Finding[]) {
    const first=findings.find(f=>f.level==='error');
    super(detail,{code:first?.code,field:first?.path,line:first?.line,column:first?.column});
  }
}
export class PackBlocked extends LocatedError {
  constructor(readonly report:PackReport & {errors:number}) {
    const first=report.issues.find(i=>i.level==='error');
    super(msg('native.checkBlocked',{count:report.errors}),{
      path:first?.path,code:first?.code,field:first?.field,line:first?.line,column:first?.column,
    });
  }
}

// Keep the transport bounded. Preserve examples of less frequent problems even
// when the pack contains thousands of variants using the same deprecated field.
class Examples {
  private groups=new Map<string,PackIssue[]>();
  count=0;
  add(issue:PackIssue) {
    const key=typeof issue.message==='string'?issue.code:issue.message.key;
    this.count++;
    const group=this.groups.get(key)??[];
    if (!this.groups.has(key) && this.groups.size<200) this.groups.set(key,group);
    if (group.length<100) group.push(issue);
  }
  list() {
    const issues:PackIssue[]=[];
    for(let n=0;n<100 && issues.length<this.count && issues.length<100;n++) {
      for(const group of this.groups.values()) if (group[n]) {
        issues.push(group[n]);
        if (issues.length===100) break;
      }
    }
    return issues;
  }
}

export class PackWarnings {
  private warnings=new Examples();
  private errors=new Examples();
  constructor(readonly review=false) {}
  add(issue:PackIssue) {this.warnings.add({...issue,level:'warning'});}
  block(issue:PackIssue) {
    if (!this.review) throw failure('errors.file',{path:issue.path,reason:issue.message});
    this.errors.add({...issue,level:'error'});
  }
  capture(path:string,error:unknown,code='file') {
    if (!this.review) throw error;
    if (error instanceof DocumentFailure) return this.collect(path,error.findings);
    const detail=diagnostic(error);
    const message=typeof detail!=='string' && detail.key==='errors.file' && detail.params?.path===path
      ? detail.params.reason as Text : detail;
    this.block({path,field:[],code,message});
  }
  collect(path:string,items:Finding[]) {
    const seen=new Set<string>();
    for (const i of items) {
      const key=JSON.stringify([i.level,i.line,i.column,i.path,i.message]);
      if (seen.has(key)) continue;
      seen.add(key);
      const issue={path,field:i.path,code:i.code??'recipe',message:i.message,...(i.line?{line:i.line}:{}),
        ...(i.column?{column:i.column}:{})};
      if (i.level==='error') this.block(issue);
      else if (i.level==='warning') this.add(issue);
    }
  }
  report(basis?:string):PackReport {
    const warnings=this.warnings.count,errors=this.errors.count;
    const issues=this.errors.list().concat(this.warnings.list()).slice(0,100);
    // This runs before the pack payload is returned to ZIP or the runtime.
    const report:PackReport=basis?{warnings,issues,basis}:{warnings,issues};
    if (errors) throw new PackBlocked({...report,errors});
    return report;
  }
}
