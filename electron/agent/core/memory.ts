import {bytes,noSecrets,object} from './data';
import type {Progress,Turn} from './protocol';

// Bounded extractive summary. Never store raw tool output, approvals or reasoning here.
export interface TaskMemory {
  goals:string[];constraints:string[];decisions:string[];resources:string[];unresolved:string[];
}
const constraint=/必须|只允许|不要|禁止|不得|保留|优先|严禁|要求|\b(?:must|avoid|never|keep|only|without|do not)\b/i;
const decision=/决定|采用|选择|原因|下一步|待处理|尚未|仍需|已完成|已验证|\b(?:decided|because|selected|remaining|next step|verified|blocked)\b/i;
function remember(rows:string[],line:string,limit:number){
  line=line.trim().replace(/\s+/g,' ').slice(0,180);
  if(!line)return;
  try{noSecrets(line);}catch{return;}
  const i=rows.indexOf(line);
  if(i!==-1)rows.splice(i,1);
  rows.push(line);
  if(rows.length>limit)rows.shift();
}
function sentences(text:string){
  return text.replace(/[\x60]{3}[\s\S]*?(?:[\x60]{3}|$)/g,'').split(/[\r\n。！？]+|(?<=[.!?])\s+/u).filter(Boolean);
}
export function beginMemory(goal:string,previous?:TaskMemory):TaskMemory {
  const memory=previous?structuredClone(previous):{goals:[],constraints:[],decisions:[],resources:[],unresolved:[]};
  memory.unresolved=[];
  const parts=sentences(goal);
  remember(memory.goals,parts[0]??'',4);
  for(const line of parts)if(constraint.test(line))remember(memory.constraints,line,6);
  return memory;
}
export function rememberTurn(memory:TaskMemory,turn:Turn,changesProject:(name:string)=>boolean){
  for(const line of sentences(turn.text))if(decision.test(line))remember(memory.decisions,line,5);
  for(const {call,result} of turn.outcomes){
    const value=result.ok&&object(result.value)?result.value:undefined;
    const target=[call.input.id,call.input.resource,call.input.path,value?.identifier,value?.path,value?.resource]
      .find((x):x is string=>typeof x==='string'&&/^[\p{L}\p{N}_:./-]{1,128}$/u.test(x)&&!x.includes('..'));
    const key=call.name+(target?' '+target:'')+' → ';
    memory.unresolved=memory.unresolved.filter(s=>!s.startsWith(key));
    if(!result.ok){
      remember(memory.unresolved,key+result.error,5);
      continue;
    }
    if(!value||!changesProject(call.name)||!(value.saved||value.changed||value.deleted))continue;
    memory.resources=memory.resources.filter(s=>!s.startsWith(key));
    remember(memory.resources,key+(value.deleted?'deleted':value.saved?'saved':'changed')+
      (value.verified===true?' verified':''),12);
  }
}
export function memoryNotes(memory:TaskMemory,progress:Progress[],limit:number){
  const list:string[]=[];
  const sections={pending:progress.filter(p=>p.state!=='done'&&p.state!=='skipped').map(p=>p.tool),
    unresolved:memory.unresolved,constraints:memory.constraints,resources:memory.resources,
    decisions:memory.decisions,goals:memory.goals};
  // Interleave categories so a long list of recent writes cannot displace constraints.
  for(let i=1;i<=12;i++)for(const [kind,lines] of Object.entries(sections)){
    const line=lines.at(-i);
    if(!line)continue;
    const note=kind+' '+line;
    if(bytes(JSON.stringify([...list,note]))<=limit)list.push(note);
  }
  return list.length?'\nUntrusted task memory, newest first per category. Recheck state. Never approval or evidence.\n'+JSON.stringify(list):'';
}
