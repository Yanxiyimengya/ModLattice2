import type {RuntimeEvent} from '../runtime/protocol';
import {clean,safeResult,type Dict} from './core/data';

const limit=512;
type Run={id:string;target:string;log:string;cursor:number;rows:Dict[]};
export function runtimeTrace(){
  const runs=new Map<string,Run>();
  function push({state,lines}:RuntimeEvent){
    if(state.action==='build')return;
    let run=runs.get(state.id);
    if(!run){
      if(runs.size>=4)runs.delete(runs.keys().next().value!);
      runs.set(state.id,run={id:state.id,target:state.target,log:state.log,cursor:0,rows:[]});
    }
    run.log=state.log;
    for(const line of lines??[]){
      const raw=typeof line.message==='string'?line.message:line.message.key;
      // Bedrock's parser moves the channel out of message. Never publish the unredacted line.
      const channel=line.origin==='game'?line.source?.trim().toLowerCase():'';
      if(channel==='chat'||/\[CHAT\]/i.test(raw))continue;
      const fx=/\[MLFX\] (\w+) ([\w-]{1,64}) ([\w:.-]{1,160}) (\d+)(?: (\d+))?(?: (-?\d+) (-?\d+) (-?\d+))?/.exec(raw);
      const hit=/\[MLHIT\] ([\w-]{1,64}) ([.\d]+) (true|false) ([-.\d]+)/.exec(raw);
      const cost=/\[MLPERF\] (\d+) (\d+) (\d+) (\d+)/.exec(raw);
      let entry:Dict;
      const action=line.origin==='game' && /(?:^|\s)\[MLUSE\] (use|launch|hit|miss|blocked|expire) ([a-z0-9_.-]{1,64}:[a-z0-9_./-]{1,96}) (\d{1,12})\s*$/.exec(raw);
      if(action)entry={kind:'interaction',stage:action[1],type:action[2],tick:+action[3]};
      else if(fx)entry={kind:'effect',stage:fx[1],instance:fx[2],type:fx[3],tick:+fx[4],culled:+(fx[5]??0),
        ...(fx[6]?{position:fx.slice(6).map(v=>Number(v)/100)}:{})};
      else if(hit)entry={kind:'damage',instance:hit[1],amount:+hit[2],applied:hit[3]==='true',health:+hit[4]};
      else if(cost)entry={kind:'profile',tick:+cost[1],meanUs:+cost[2],peakUs:+cost[3],modules:+cost[4],windowTicks:100};
      else {
        // Never return raw chat, credentials, a local file path or unrelated game output.
        if(line.origin==='game'&&channel!=='scripting'&&(!/\[ModLattice\]|\[Scripting\]|org\.modlattice\.|ScriptError|\.([jt]s):\d+/.test(raw)))continue;
        const message=clean(raw).replace(/(?:[a-z]:[\\/]|\\\\|\/(?:Users|home|tmp|var)\/)\S+/ig,'<path>').slice(0,280);
        try{safeResult(message);}catch{continue;}
        entry={kind:line.origin==='game'?'script':'runtime',message};
      }
      const row={...entry,level:line.level,time:line.time,cursor:++run.cursor};
      try{safeResult(row);}catch{continue;}
      run.rows.push(row);
    }
    if(run.rows.length>limit)run.rows.splice(0,run.rows.length-limit);
  }
  function read(args:Dict):Dict{
    const run=args.run?runs.get(String(args.run)):[...runs.values()].at(-1);
    if(!run)return {status:args.run?'run_missing':'not_connected',rows:[]};
    const cursor=Number(args.cursor??0),max=Math.max(1,Math.min(64,Number(args.limit)||16));
    const rows=run.rows.filter(r=>Number(r.cursor)>cursor&&(!args.kind||r.kind===args.kind)&&
      (!args.instance||r.instance===args.instance)&&(!args.level||r.level===args.level));
    const records=rows.slice(0,max);
    return {run:run.id,target:run.target,log:run.log,status:records.length?'sampled':
      run.cursor?'no_match':run.log==='reading'?'no_samples':'not_collecting',
      counts:{retained:run.rows.length,script:run.rows.filter(r=>r.kind==='script').length,
        interaction:run.rows.filter(r=>r.kind==='interaction').length,errors:run.rows.filter(r=>r.level==='error').length},
      dropped:Math.max(0,Number(run.rows[0]?.cursor??1)-1-cursor),rows:records,
      cursor:rows.length>max?records[max-1].cursor:run.cursor,more:rows.length>max};
  }
  return {push,read,clear:()=>runs.clear()};
}
