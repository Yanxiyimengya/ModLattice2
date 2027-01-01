import {capability} from '../compatibility/bedrock';
import {context,release,versionNumber,type Decision,type TargetLike} from '../compatibility/target';
import {vanillaDecision} from '../compatibility/vanilla';
import {display,msg,type Text} from '../../../i18n';
import {DocumentFailure} from '../compatibility/report';
import {commandDiagnosticGenerator} from '../language/mct/langcore/mcfunction/CommandDiagnostics';
import {getExecutedCommandSegments} from '../language/mct/langcore/mcfunction/CommandSegments';
import type {IDiagnostic} from '../language/mct/langcore/json/JsonDiagnostics';

export interface CommandIssue extends IDiagnostic {reason?:Text}
export const commandMessage=(d:CommandIssue)=>msg('native.commandLine',{line:d.startLine,column:d.startColumn,reason:d.reason??d.message});

// Reuse the language engine. A language-server call supplies its existing
// diagnostics (including workspace references), while disk checks run offline.
export function functionIssues(source:string,target:TargetLike,minEngineVersion?:string,existing?:IDiagnostic[]):CommandIssue[] {
  const ctx=context(target);
  const known=!!release(ctx.version);
  const initial=existing??commandDiagnosticGenerator.analyzeFile(source,{minEngineVersion});
  const lines=source.split('\n');
  const result:CommandIssue[]=[];
  for (const issue of initial) {
    if (issue.code==='UNKNOWN_COMMAND') {
      const name=lines[issue.startLine-1]?.slice(issue.startColumn-1,issue.endColumn-1).toLowerCase();
      if (name==='volumearea' || /^[\w.-]+:[\w.-]+$/i.test(name)) {
        if (name==='volumearea' && known && versionNumber(ctx.version)<versionNumber('1.21.20')) continue;
        const reason=name==='volumearea'?msg('native.commandVolume'):msg('native.commandCustom',{name});
        result.push({...issue,reason,message:display(reason,'en-US'),severity:2,code:'UNVERIFIED_COMMAND'});
        continue;
      }
    }
    result.push(issue);
  }
  for (const [n,line] of lines.entries()) {
    const start=line.search(/\S/);
    if (start<0 || line[start]==='#') continue;
    const add=(offset:number,length:number,reason:Text,error:boolean,code:string)=>{
      result.push({source:'Bedrock',code,startLine:n+1,endLine:n+1,startColumn:offset+1,endColumn:offset+length+1,
        severity:error?1:2,reason,message:display(reason,'en-US')});
    };
    if (line[start]==='/') add(start,1,msg('native.commandSlash'),false,'COMMAND_SLASH');
    if (!known || !/\b(?:place|aimassist|controlscheme|camera)\b/i.test(line)) continue;
    for (const {name,offset,args} of getExecutedCommandSegments(line)) {
      const check=(d:Decision,at?:number)=>{
        if (!d.reason) return;
        const token=at!==undefined?args[at]:undefined;
        add(offset+(token?.start??0),token?.value.length??name.length,d.reason,!d.allowed && d.status!=='unknown','COMMAND_VERSION');
      };
      if (name==='aimassist' || name==='controlscheme') check(capability(ctx,'command.'+name));
      if (name==='place') {
        const action=args[0]?.value.toLowerCase();
        if (!['feature','featurerule','structure','jigsaw'].includes(action)) continue;
        check(capability(ctx,'command.place.'+action),0);
        const parameter=action==='structure'?8:action==='jigsaw'?9:-1;
        if (parameter>=0 && args[parameter]) check(capability(ctx,'command.place.liquidSettings'),parameter);
      }
      if (name==='camera' && args[1]?.value==='set' && args[2]?.value.startsWith('minecraft:'))
        check(vanillaDecision(ctx,args[2].value,'camera'),2);
    }
  }
  return result;
}

export function validateFunction(source:string,target:TargetLike,engine?:string) {
  const issues=functionIssues(source,target,engine);
  const error=issues.find(i=>i.severity===1);
  if (error) throw new DocumentFailure(msg('errors.file',{path:msg('kind.function'),reason:commandMessage(error)}),
    issues.filter(i=>i.severity===1 || i.severity===2).map(i=>({path:[],line:i.startLine,column:i.startColumn,code:i.code??'command',
      message:i.reason??i.message,level:i.severity===1?'error':'warning'})));
  return issues.filter(i=>i.severity===2);
}
