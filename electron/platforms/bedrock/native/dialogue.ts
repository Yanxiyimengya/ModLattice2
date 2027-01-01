import {findNodeAtLocation,parseTree} from 'jsonc-parser';
import {failure} from '../../../i18n';
import {getExecutedCommandSegments,type ICommandSegment} from '../language/mct/langcore/mcfunction/CommandSegments';
import {commandDiagnosticGenerator} from '../language/mct/langcore/mcfunction/CommandDiagnostics';
import type {Field} from '../references/graph';

export type SceneToken={action:'open'|'change';value:string;start:number;end:number};
const literal=(s:string)=>/^[\w.:-]+$/.test(s);
export function dialogueField(p:Field) {
  return p[0]==='minecraft:npc_dialogue' && p[1]==='scenes' && Number.isInteger(p[2]) &&
    (p.length===5 && (p[3]==='on_open_commands'||p[3]==='on_close_commands') && Number.isInteger(p[4]) ||
     p.length===7 && p[3]==='buttons' && Number.isInteger(p[4]) && p[5]==='commands' && Number.isInteger(p[6]));
}

// Offsets refer to the decoded command, including leading slash and execute context.
export function sceneArgument(segment:ICommandSegment):SceneToken|undefined {
  const {name,args,offset}=segment;
  const action=args[0]?.value.toLowerCase();
  if(name!=='dialogue'||(action!=='open'&&action!=='change'))return;
  const arg=args[action==='open'?3:2];
  if(!arg)return; // Opening an NPC's current scene has no explicit scene reference.
  const quoted=arg.value.startsWith('"') && arg.value.endsWith('"');
  const value=quoted?arg.value.slice(1,-1):arg.value;
  if(!value)return;
  return {action,value,start:offset+arg.start+Number(quoted),end:offset+arg.end-Number(quoted)};
}

export function writableScene(command:string) {
  if(/[\r\n]/.test(command))return;
  const segments=getExecutedCommandSegments(command);
  const last=segments.at(-1);
  const token=last && sceneArgument(last);
  // A selector split into several tokens or an unsupported suffix is unsafe to rewrite.
  if(!last||!token||last.args.length>4||!literal(token.value)||command.slice(token.start,token.end)!==token.value||
      commandDiagnosticGenerator.analyzeFile(command).some(i=>i.severity===1))return;
  return token;
}

// Walk raw JSON escape sequences without normalizing any unaffected bytes.
// A \uXXXX escape, including each half of a surrogate pair, is one UTF-16 unit.
export function stringSpan(text:string,offset:number,decoded:string,start:number,end:number,value:string) {
  if(text[offset]!=='"'||!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<=start||
      end>decoded.length||decoded.slice(start,end)!==value)throw failure('documents.changed');
  let pos=offset+1,from=pos;
  for(let i=0;i<end;i++){
    if(i===start)from=pos;
    pos+=text[pos]==='\\'?(text[pos+1]==='u'?6:2):1;
  }
  return {start:from,end:pos};
}

export function replaceScene(text:string,field:Field,expected:string,token:SceneToken,next:string) {
  if(!dialogueField(field)||!literal(next))throw failure('errors.fieldStructure');
  const bom=Number(text.startsWith('\uFEFF'));
  const tree=parseTree(text.slice(bom)),node=tree&&findNodeAtLocation(tree,field);
  const actual=writableScene(expected);
  if(node?.type!=='string'||node.value!==expected||!actual||token.start!==actual.start||
     token.end!==actual.end||token.value!==actual.value||token.action!==actual.action)throw failure('documents.changed');
  if(next===token.value)return text;
  const range=stringSpan(text,node.offset+bom,expected,actual.start,actual.end,actual.value);
  const result=text.slice(0,range.start)+next+text.slice(range.end);
  const changed=expected.slice(0,actual.start)+next+expected.slice(actual.end);
  const verified=writableScene(changed);
  if(verified?.value!==next||verified.start!==actual.start||verified.action!==actual.action)throw failure('documents.changed');
  return result;
}
