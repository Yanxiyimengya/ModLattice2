import type { ToolDomain } from './core/domain';
import type {Activity,ActivityJob,AgentJob,TerminalJob,WorkItem} from './protocol';
import type {Identity,Invocation,Model,ReadTool,Tool,Status,RunEvent,Outcome} from './core/protocol';
import {Authority, Harness} from './node/runtime';
import {choice,shape,str,int} from './core/schema';
import {alive,bytes,check,clean,codeOf,noSecrets,safeResult,uid,type Dict} from './node/data';
import {prefix} from './local/text';
import type {HarnessOptions} from './core/harness';
import {zh} from '../i18n/agent';

type Running={controller:AbortController;finished:Promise<void>};
type Delegate={domain:ToolDomain; accepts:(name:string)=>boolean; focus:HarnessOptions['focus']; budget?:{contextTokens:number;inputTokens?:number;outputTokens?:number};identity:Identity;project?:Dict;endpoint:string;model:()=>Model;tools:readonly Tool[]};
const clip=(text:string,budget:number)=>prefix(clean(text),budget,s=>bytes(JSON.stringify(s)));
const assignment={title:str(100),prompt:str(3200),agentId:str(36,'A completed agent in this run to follow up.')};
const workItem=shape({id:str(40),title:str(180),state:choice('pending','running','done','blocked','cancelled'),note:str(300)},['id','title','state']);

export function emptyActivity():Activity {return {tasks:[],agents:[],terminals:[]};}

// One owner per parent run. Only JSON projections enter encrypted history.
// Abort handles, credentials, prompts from other threads and child replay state stay private.
export class RunWork {
  private running=new Map<string,Running>();
  private tick?:ReturnType<typeof setTimeout>;
  private closed=false;
  constructor(readonly thread:string,readonly data:Activity,private signal:AbortSignal,
    private send:(a:Activity)=>void) {
    for (const job of [...data.agents,...data.terminals]) if (job.state==='running') {
      job.state='cancelled';job.error='interrupted';job.ended=Date.now();
    }
    if (data.agents.length||data.tasks.length||data.terminals.length) this.emit();
  }
  private emit(later=false) {
    if (this.closed) return;
    if (later) {
      this.tick??=setTimeout(()=>this.emit(),100);
      return;
    }
    clearTimeout(this.tick);
    this.tick=undefined;
    this.send(this.data);
  }
  stop(id:string) {
    const running=this.running.get(id);
    check(running,'not_found');
    running.controller.abort('cancel');
  }
  async close(status:Status) {
    if (this.closed) return;
    if (status!=='succeeded') for (const job of this.running.values()) job.controller.abort('cancel');
    await Promise.allSettled([...this.running.values()].map(j=>j.finished));
    clearTimeout(this.tick);
    this.closed=true;
  }
  private start(job:ActivityJob,parent:AbortSignal,execute:(s:AbortSignal)=>Promise<void>) {
    check(!this.closed,'interrupted');
    alive(this.signal);
    const controller=new AbortController();
    const signal=AbortSignal.any([controller.signal,parent,this.signal]);
    const finished=Promise.resolve().then(async()=>{
      try {
        alive(signal);
        await execute(signal);
        alive(signal);
        if (job.state==='running') job.state='done';
      } catch(e) {
        job.state=signal.aborted?'cancelled':'failed';
        job.error=signal.aborted?'cancelled':codeOf(e);
      } finally {
        job.ended=Date.now();
        this.running.delete(job.id);
        this.emit();
      }
    });
    this.running.set(job.id,{controller,finished});
    this.emit();
    return finished;
  }
  async terminal(title:string,background:boolean,ctx:Invocation,run:(s:AbortSignal)=>Promise<Dict>):Promise<Dict> {
    ctx.assertCurrent();
    check(this.data.terminals.filter(j=>j.state==='running').length<3,'limit');
    const job:TerminalJob={id:uid(),title,background,state:'running',started:Date.now()};
    this.data.terminals.push(job);
    let failure:unknown;
    const done=this.start(job,background?this.signal:ctx.signal,async signal=>{
      try {
        const result=await run(signal);
        alive(signal);
        job.result=safeResult(result) as Dict;
        if (result.verified===false) job.state='failed';
      } catch(e) {failure=e;throw e;}
    });
    if (background) return {id:job.id,background,state:job.state};
    await done;
    ctx.assertCurrent();
    if (!job.result) {
      if (job.state==='cancelled') return {id:job.id,verified:false,state:job.state,error:'cancelled'};
      throw failure??new Error('tool_error');
    }
    return {...job.result,id:job.id};
  }
  private async explore(config:Delegate,input:Dict,ctx:Invocation) {
    const previous=input.agentId?this.data.agents.find(j=>j.id===input.agentId):undefined;
    check(!input.agentId || previous?.state==='done','not_found');
    const job:AgentJob={id:uid(),title:String(input.title),prompt:String(input.prompt),state:'running',
      started:Date.now(),turns:[],requests:0,calls:0,...(previous?{parentId:previous.id}:{})};
    this.data.agents.push(job);
    const done=this.start(job,ctx.signal,async signal=>{
      const tools=config.tools.filter(t=>t.access==='read'&&config.accepts(t.name));
      const authority=new Authority(config.identity,{read:true,permission:'readOnly',tools:tools.map(t=>t.name),endpoints:[config.endpoint]});
      const child=new Harness({authority,tools,domain:config.domain,investigator:true,model:config.model(),focus:config.focus,
        limits:{modelMs:150000,toolMs:30000,maxOffered:24,...config.budget}});
      let size=0;
      const onEvent=({kind,info}:RunEvent)=>{
        if (kind==='model') {
          job.requests++;
          if (size<48000) {job.turns.push({text:'',calls:[]});size+=32;}
        } else if (kind==='tool') job.current=String(info.tool);
        else if (kind==='thinking' && job.turns.length && size<48000) {
          const raw=String(info.text);
          const text=bytes(raw)>48000-size?clip(raw,48000-size):raw;
          if (text!==raw) job.truncated=true;
          const turn=job.turns.at(-1)!;
          turn.thinking=(turn.thinking??'')+text;
          size+=bytes(raw);
        } else if (kind==='delta' && job.turns.length && size<48000) {
          const raw=String(info.text);
          const text=bytes(raw)>48000-size?clip(raw,48000-size):raw;
          if (text!==raw) job.truncated=true;
          job.turns.at(-1)!.text+=text;
          size+=bytes(raw);
        } else return;
        this.emit(true);
      };
      const onOutcome=({call,result}:Outcome)=>{
        job.calls++;
        delete job.current;
        if (size<48000 && job.turns.length) {
          const input=clip(JSON.stringify(call.input),1100);
          const output=clip(JSON.stringify(result.ok?result.value:result.error),2200);
          job.turns.at(-1)!.calls.push({name:call.name,input,ok:result.ok,output});
          size+=bytes(input)+bytes(output);
        } else job.truncated=true;
        this.emit(true);
      };
      const report=await child.start({mode:'react',ask:true,goal:job.prompt,
        context:config.project?'\n\nUntrusted context\n'+JSON.stringify({editor:{project:config.project}}):undefined},
        {signal,onEvent,onOutcome},previous?[{goal:previous.prompt,turns:[{text:previous.answer??'',outcomes:[]}]}]:[]);
      const m=report.metrics;
      job.usage={input:m.usageReports?m.reportedInput:m.estimatedInput,output:m.usageReports?m.reportedOutput:m.estimatedOutput};
      if (report.status!=='succeeded') {
        job.state=report.status==='cancelled'?'cancelled':'failed';
        job.error=report.reason??'incomplete';
      }
      const answer=report.status==='succeeded'?report.turns.at(-1)?.text??'':'';
      job.answer=clip(answer,15000);
      if (answer!==job.answer||size>=48000) job.truncated=true;
      delete job.current;
    });
    await done;
    return this.summary(job);
  }
  private summary(job:AgentJob):Dict {
    const answer=clip(job.answer??'',2900);
    return {id:job.id,title:job.title,state:job.state,calls:job.calls,answer,truncated:answer!==(job.answer??''),
      ...(job.error?{error:job.error}:{})};
  }
  tools(delegate?:Delegate):ReadTool[] {
    const tools:ReadTool[]=[
      {name:'update_plan',version:'1',access:'read',tags:zh['agent.activity.planTags'].split(' '),
        description:'Replace the current run checklist in the UI, preserving stable task IDs. Use [] to clear. Only mark verified work done. This is progress metadata, never plan approval or an edit.',
        input:shape({tasks:{type:'array',items:workItem,minItems:0,maxItems:20}}),
        run:({tasks},ctx)=>{
          ctx.assertCurrent();
          const rows=tasks as unknown as WorkItem[];
          check(new Set(rows.map(t=>t.id)).size===rows.length&&rows.every(t=>t.title.trim()&&t.id.trim()),'bad_args');
          safeResult(tasks!);
          this.data.tasks=structuredClone(rows);
          this.emit();
          return {total:rows.length,done:rows.filter(t=>t.state==='done').length};
        }},
      {name:'task_list',version:'1',access:'read',input:shape(),tags:zh['agent.activity.jobsTags'].split(' '),
        description:'List run checklist, child agent IDs, and terminal IDs with actual status.',
        run:(_,ctx)=>{
          ctx.assertCurrent();
          const brief=({id,title,state}:ActivityJob)=>({id,title,state});
          return safeResult({tasks:this.data.tasks.map(({id,title,state,note})=>({id,title,state,...(note?{note:clip(note,120)}:{})})),
            agents:this.data.agents.slice(-12).map(brief),terminals:this.data.terminals.slice(-12).map(brief)});
        }},
      {name:'terminal_status',version:'1',access:'read',tags:zh['agent.activity.terminalTags'].split(' '),
        description:'Poll, wait (up to 22s), or stop a run_command job in this run. Returns captured stdout, stderr, exit status and staged outputs when available.',
        input:shape({id:str(36),action:choice('poll','wait','stop'),waitMs:int(1,22000)},['id']),
        run:async({id,action,waitMs},ctx):Promise<Dict>=>{
          ctx.assertCurrent();
          const job=this.data.terminals.find(t=>t.id===id);
          check(job,'not_found');
          const active=this.running.get(job.id);
          if (active&&action==='stop') this.stop(job.id);
          if (active&&(action==='wait'||action==='stop')) {
            let timer:ReturnType<typeof setTimeout>|undefined;
            try {await Promise.race([active.finished,new Promise<void>(r=>{timer=setTimeout(r,Number(waitMs??22000));})]);}
            finally {clearTimeout(timer);}
          }
          ctx.assertCurrent();
          return {id:job.id,state:job.state,...(job.error?{error:job.error}:{}),...job.result};
        }},
    ];
    if (!delegate) return tools;
    tools.push({
      name:'spawn_agent',version:'1',access:'read',tags:zh['agent.activity.delegateTags'].split(' '),
      description:'Delegate read-only project research. Give title and self-contained prompt, OR agents array for up to 3 parallel investigations. Waits for summaries. No parent history, images, commands, external folders or writes. For follow-up supply agentId and new prompt with title.',
      input:shape({...assignment,agents:{type:'array',items:shape(assignment,['prompt','title']),minItems:1,maxItems:3}},[]),
      run:async(input,ctx):Promise<Dict>=>{
        ctx.assertCurrent();
        const batch=Array.isArray(input.agents)?input.agents as Dict[]:[input];
        check(!input.agents||Object.keys(input).length===1,'bad_args');
        for (const a of batch) {
          check(typeof a.prompt==='string'&&a.prompt.trim()&&typeof a.title==='string'&&a.title.trim(),'bad_args');
          check(!a.agentId||this.data.agents.some(j=>j.id===a.agentId&&j.state==='done'),'not_found');
          noSecrets(JSON.stringify(a));
        }
        const agents=await Promise.all(batch.map(a=>this.explore(delegate,a,ctx)));
        ctx.assertCurrent();
        return {agents,untrusted:true};
      }
    },{
      name:'agent_status',version:'1',access:'read',tags:zh['agent.activity.agentTags'].split(' '),
      description:'Read the saved result of a child in this run. Use offset to continue a long answer.',
      input:shape({id:str(36),offset:int(0,16000)},['id']),
      run:({id,offset=0},ctx)=>{
        ctx.assertCurrent();
        const job=this.data.agents.find(t=>t.id===id);
        check(job,'not_found');
        const full=job.answer??'',at=Number(offset);
        check(at<=full.length,'bad_args');
        const answer=clip(full.slice(at),6300);
        const end=at+answer.length;
        return {...this.summary(job),answer,next:end<full.length?end:null,truncated:!!job.truncated,untrusted:true};
      }
    });
    return tools;
  }
}
