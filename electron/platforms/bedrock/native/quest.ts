// A deliberately small, reversible subset of Bedrock commands. No sidecar.
export const actions=['open','change','addTag','removeTag','function','give','clear','playsound','tellraw','title','heading','setScore','addScore','removeScore'] as const;
export type Action=typeof actions[number];
export const tests=['tag','noTag','item','noItem','score'] as const;
export type Test=typeof tests[number];
export type Guard={kind:Test;id:string;count:number};
export type Step={kind:Action;actor:string;id:string;count:number;guards:Guard[];slash:boolean};
export const step=(kind:Action,npc:boolean):Step=>({kind,actor:npc?'@initiator':'@s',id:'',count:1,guards:[],slash:false});
export const actors=['@initiator','@s','@p','@a','@r'];
const word=/^[a-zA-Z0-9_.-]+$/;
const objective=(id:string)=>word.test(id)&&id.length<=16;
const item=/^(?:[a-z0-9_.-]+:)?[a-z0-9_.-]+$/;
const whole=(n:number,low=1)=>Number.isInteger(n)&&n>=low&&n<=2147483647;
export function compileStep(s:Step,npc:boolean){
  const {kind:k,actor,id,count:n,guards}=s;
  if(!actors.includes(actor)||!id.trim()||/[\r\n\0]/.test(id)||!npc&&(s.slash||actor==='@initiator'))return;
  const flags:string[]=[];
  let tail='',score=false,hasItem=false;
  for(const c of guards){
    if(!c.id)return;
    if(c.kind==='tag'||c.kind==='noTag'){
      if(!word.test(c.id))return;
      flags.push('tag='+(c.kind==='tag'?'':'!')+c.id);
    }else if(c.kind==='score'){
      if(score||!objective(c.id)||!whole(c.count,-2147483648))return;
      flags.push('scores={'+c.id+'='+c.count+'..}');score=true;
    }else if(c.kind==='item'||c.kind==='noItem'){
      if(!item.test(c.id)||!whole(c.count))return;
      const test='hasitem={item='+c.id+',quantity='+c.count+'..}';
      if(c.kind==='noItem')tail+=' unless entity @s['+test+']';
      else if(hasItem)tail+=' if entity @s['+test+']';
      else {flags.push(test);hasItem=true;}
    }else return;
  }
  const filter=flags.length?'['+flags.join(',')+']':'';
  const slash=s.slash?'/':'';
  if(k==='open'||k==='change'){
    // Never execute as the player here. @s must remain the NPC.
    if(!npc||!/^[\w.:-]+$/.test(id)||tail||guards.length&&actor!=='@initiator')return;
    const gate=filter?'execute if entity '+actor+filter+' run ':'';
    return slash+gate+(k==='open'?'dialogue open @s '+actor+' '+id:'dialogue change @s '+id+' '+actor);
  }
  const wrap=guards.length>0||k==='function'&&actor!=='@s';
  const who=wrap?'@s':actor;
  let cmd:string;
  switch(k){
    case 'addTag':case 'removeTag':
      if(!word.test(id))return;
      cmd='tag '+who+(k==='addTag'?' add ':' remove ')+id;break;
    case 'function':
      if(!/^[\w.-]+(?:\/[\w.-]+)*$/.test(id)||id.split('/').some(p=>p==='.'||p==='..'))return;
      cmd='function '+id;break;
    case 'give':case 'clear':
      if(!item.test(id)||!whole(n)||k==='give'&&n>32767)return;
      cmd=k+' '+who+' '+id+(k==='give'?' ':' 0 ')+n;break;
    case 'playsound':
      if(!/^[\w.:-]+$/.test(id))return;
      cmd='playsound '+id+' '+who;break;
    case 'title':case 'heading':case 'tellraw':
      cmd=(k==='tellraw'?'tellraw '+who+' ':'titleraw '+who+(k==='title'?' actionbar ':' title '))+JSON.stringify({rawtext:[{text:id}]});break;
    case 'setScore':case 'addScore':case 'removeScore':
      if(!objective(id)||!whole(n,k==='setScore'?-2147483648:0))return;
      cmd='scoreboard players '+k.slice(0,-5)+' '+who+' '+id+' '+n;break;
    default:return;
  }
  return slash+(wrap?'execute as '+actor+filter+tail+' run ':'')+cmd;
}

// Promote to blocks only if re-emission reproduces the decoded line exactly.
// Whitespace variants, quoted selectors, extra arguments and rawtext with
// translation or score components stay in the source editor.
export function parseStep(line:string,npc:boolean):Step|undefined{
  if(!line||line.length>32768)return;
  const s=step('function',npc);
  s.slash=line.startsWith('/');
  let cmd=line.slice(+s.slash);
  const context=/^execute (as|if entity) (@\w+)(?:\[([^\]]+)\])?((?: (?:if|unless) entity @s\[[^\]]+\])*) run (.+)$/.exec(cmd);
  if(context){
    s.actor=context[2];cmd=context[5];
    for(const test of (context[3]??'').split(/,(?=tag=|hasitem=|scores=)/).filter(Boolean)){
      const match=/^hasitem=\{item=([\w.:-]+),quantity=(\d+)\.\.\}$/.exec(test);
      const score=/^scores=\{([\w.-]+)=(-?\d+)\.\.\}$/.exec(test);
      if(match)s.guards.push({kind:'item',id:match[1],count:+match[2]});
      else if(score)s.guards.push({kind:'score',id:score[1],count:+score[2]});
      else if(test.startsWith('tag='))s.guards.push({kind:test[4]==='!'?'noTag':'tag',id:test.slice(test[4]==='!'?5:4),count:1});
      else return;
    }
    for(const m of context[4].matchAll(/(unless|if) entity @s\[hasitem=\{item=([\w.:-]+),quantity=(\d+)\.\.\}\]/g))
      s.guards.push({kind:m[1]==='unless'?'noItem':'item',id:m[2],count:+m[3]});
  }
  const [verb,a,b,c,d,e]=cmd.split(' ');
  const target=(who:string)=>{if(!context)s.actor=who};
  switch(verb){
    case 'dialogue':s.kind=a as Action;s.id=a==='open'?d:c;target(a==='open'?c:d);break;
    case 'tag':s.kind=b==='add'?'addTag':'removeTag';s.id=c;target(a);break;
    case 'function':s.kind='function';s.id=a;target('@s');break;
    case 'give':case 'clear':s.kind=verb;s.id=b;s.count=Number(verb==='give'?c:d);target(a);break;
    case 'playsound':s.kind='playsound';s.id=a;target(b);break;
    case 'scoreboard':s.kind=(b+'Score') as Action;target(c);s.id=d;s.count=Number(e);break;
    case 'tellraw':case 'titleraw':
      s.kind=verb==='tellraw'?'tellraw':b==='title'?'heading':'title';target(a);
      try{s.id=JSON.parse(cmd.slice(cmd.indexOf('{'))).rawtext[0].text}catch{return;}
      break;
    default:return;
  }
  if(typeof s.id!=='string'||compileStep(s,npc)!==line)return;
  return s;
}

export function functionLines(raw:string){
  const lines:{at:number;end:number;after:number;command:string;line:number}[]=[];
  let at=Number(raw.startsWith('\uFEFF')),line=0;
  while(at<raw.length){
    const lf=raw.indexOf('\n',at),after=lf<0?raw.length:lf+1;
    const end=lf<0?after:lf-Number(raw[lf-1]==='\r');
    const command=raw.slice(at,end);line++;
    if(command.trim()&&!command.trimStart().startsWith('#'))lines.push({at,end,after,command,line});
    at=after;
  }
  return lines;
}
export function changeLine(raw:string,command:string|undefined,index?:number,expected?:string){
  if(command!==undefined&&(!command.trim()||/[\r\n\0]/.test(command)))throw Error('command');
  if(index===undefined){
    if(!command)return raw;
    const eol=raw.includes('\r\n')?'\r\n':'\n';
    return raw+(raw.length>Number(raw.startsWith('\uFEFF'))&&!raw.endsWith('\n')?eol:'')+command+eol;
  }
  const row=functionLines(raw)[index];
  if(!row||row.command!==expected)throw Error('revision');
  return raw.slice(0,row.at)+(command??'')+raw.slice(command===undefined?row.after:row.end);
}


// Reuse the original command positions, leaving comments, BOM, blank lines
// and even mixed line endings outside the edited tokens.
export function writeSequence(raw:string,lines:string[]){
  const rows=functionLines(raw);
  let at=0,result='';
  for(const [i,row] of rows.entries()){
    const line=lines[i];
    if(line!==undefined&&(!line.trim()||/[\r\n\0]/.test(line)))throw Error('command');
    result+=raw.slice(at,row.at)+(line??'');
    at=line===undefined?row.after:row.end;
  }
  result+=raw.slice(at);
  for(let i=rows.length;i<lines.length;i++)result=changeLine(result,lines[i]);
  return result;
}
