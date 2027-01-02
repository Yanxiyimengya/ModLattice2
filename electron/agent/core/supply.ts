import {inputBudget} from './budget';
import { genericDomain, type ToolDomain } from './domain';
import {estimate} from './context';
import type {Limits, ToolSpec, Turn} from './protocol';

// Select by wire cost. Preserve catalog order for a stable prefix. Exact discovery
// takes priority on the following turn even when a large schema was previously cold.
export function supply(tools:ToolSpec[],limits:Limits,turns:Turn[],loaded:string[],goal='',
  domain: ToolDomain = genericDomain,explicit:readonly string[]=loaded) {
  const latest=turns.at(-1);
  const hot=new Set(turns.slice(-3).flatMap(t=>t.outcomes.map(o=>o.call.name)));
  const {core,change,companion} = domain.families(hot);
  const context=limits.contextTokens;
  const budget=inputBudget(context,limits.inputTokens,limits.outputTokens);
  const reserve=estimate(goal)+Math.min(1900,Math.ceil(context/3))+
    Math.max(Math.floor(budget*.24),latest?Math.min(Math.floor(budget*.38),estimate(JSON.stringify(latest))+latest.outcomes.length*10):0);
  const price=tools.map((t,i)=>({i,t,cost:estimate(JSON.stringify(t))+1}));
  // Price the actual latest batch; definitions can leave room for more history by aging out.
  const total=price.reduce((n,x)=>n+x.cost,0);
  // A larger model window need not be filled with cold schemas. Spend surplus
  // on observations and the reply. Short, focused catalogs stay intact.
  // A broad family (e.g. every possible create/preview pair) used to keep
  // itself resident indefinitely. Reserve space for actual recent/discovered
  // definitions, then fill the remaining slots in the normal priority order.
  const related=price.filter(({t,cost})=>core(t.name)||loaded.includes(t.name)||hot.has(t.name)||
    change(t.name)||cost<=512&&companion(t.name)).reduce((n,x)=>n+x.cost,0);
  // A large context window is not a reason to resend every inactive schema.
  // Explicit lookups and recent errors rank ahead of ambient companions.
  const active=Math.min(turns.length<5?total:Math.max(3400,related),turns.length<2?6500:4200);
  const target=Math.max(0,Math.min(budget-reserve,Math.floor(budget*.42),active));
  if(total<=target && (!latest||turns.length<5))return tools;
  const rank=(t:ToolSpec)=>{
    if(t.name==='find_tools')return 1000;
    if(loaded.includes(t.name))return 900-loaded.indexOf(t.name);
    if(core(t.name))return 800;
    if(hot.has(t.name))return 700;
    if(change(t.name))return 600;
    if(companion(t.name))return 500;
    return 0;
  };
  const keep=new Set<number>();
  let left=target;
  for(const {t,cost,i} of price.sort((a,b)=>rank(b.t)-rank(a.t)||Number(a.cost>512)-Number(b.cost>512)||a.i-b.i)){
    if(turns.length>=5 && !rank(t) && cost>1000)continue;
    const requested=explicit.includes(t.name)&&budget-reserve-(target-left)>=cost;
    if(t.name!=='find_tools' && cost>left && !requested && !(loaded[0]===t.name && cost<budget-estimate(goal)-1600))continue;
    keep.add(i);left-=cost;
  }
  // Small/all-visible registries may not have a discovery tool.
  return tools.some(t=>t.name==='find_tools') ? tools.filter((_,i)=>keep.has(i)) : tools;
}
