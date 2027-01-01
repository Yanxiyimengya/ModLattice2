import { genericDomain, type ToolDomain } from './domain';
import {canonical, object, type Dict} from './data';
import type {DigestHost} from './runtime';
import type {Outcome, Turn} from './protocol';
import {SourceEvidence} from './sourceEvidence';

type Span=[number,number];
interface FileFact {
  path:string; version:string; hash:string; length:number; ranges:Span[]; delivered:Span[];
  pieces:Map<number,string>;
}
interface Sample { repeat:boolean; progress:boolean; cross:boolean; reused:number; research?:boolean; substantive?:boolean; factNew?:number; factReused?:number }
function add(spans:Span[],start:number,end:number) {
  const before=spans.reduce((n,[a,b])=>n+b-a,0);
  const next:Span[]=[];
  for(const [a,b] of [...spans,[start,end] as Span].sort((a,b)=>a[0]-b[0])){
    const last=next.at(-1);
    if(last && a<=last[1]) last[1]=Math.max(last[1],b);
    else next.push([a,b]);
  }
  spans.splice(0,spans.length,...next);
  return next.reduce((n,[a,b])=>n+b-a,0)-before;
}
const filesOf=(v:Dict)=>(Array.isArray(v.files)?v.files:[v]).filter(object);
// The file identity, not an unrelated directory generation, decides whether
// these exact bytes are new evidence. Snapshot checks remain in the tools.
const version=(_v:Dict,f:Dict)=>canonical([f.hash??null,f.revision??null,f.dirty??null]);
function gap(spans:Span[],length:number) {
  const offset=spans[0]?.[0]===0?spans[0][1]:0;
  return offset<length?offset:null;
}
const empty=():Sample=>({repeat:false,progress:false,cross:false,reused:0});

// One ledger per bound Run. Only lightweight delivery indexes need persisting;
// source data and version identities already live in the authenticated turns.
export class Observations {
  readonly sources:SourceEvidence;
  constructor(private readonly host: DigestHost,
    private readonly changesProject:(name:string)=>boolean=()=>false,
    private readonly domain: ToolDomain = genericDomain) {
    this.sources=new SourceEvidence(host,changesProject,domain);
  }
  readonly redundant=new Set<string>();
  private files=new Map<string,FileFact>();
  private known=new Set<string>();
  private facts=new Set<string>();
  private deliveredFacts=new Set<string>();
  private negativeFacts=new Set<string>();
  private factNotes=new Map<string,Dict>();
  private subjects=new Map<string,Dict>();
  private directory?:string;
  private lastIssue?:Dict;
  // Observation metadata is evidence for the model, never an execution limit.
  private record(key:string) {
    if(this.known.has(key))return false;
    this.known.add(key);
    return true;
  }
  delivered(o:Outcome) {
    const facts=this.domain.facts?.(o);
    if(facts)for(const key of facts.keys)this.deliveredFacts.add(this.host.digest(key));
    if(this.domain.observation(o.call.name)!=='read'||!o.result.ok||!object(o.result.value))return;
    const v=o.result.value;
    for(const f of filesOf(v)){
      const fact=this.files.get(String(f.path));
      if(fact && fact.version===version(v,f) && typeof f.text==='string' && f.sourceOffset===undefined)
        add(fact.delivered,Number(f.offset??0),Number(f.offset??0)+f.text.length);
    }
  }
  observe({call,result,operation}:Outcome,polling=false) {
    this.sources.observe({call,result,operation});
    const row=empty(),{name,input}=call;
    const kind = this.domain.observation(name);
    if(!result.ok){
      this.lastIssue={tool:name,error:result.error,action:result.action??null,
        ...(result.repair?{repair:result.repair}:{})};
      // Do not count a stream of different invalid arguments as evidence.
      if(result.error==='not_found' && typeof input.path==='string'){
        // A new miss is diagnostic evidence, but cannot erase a sequence of
        // already-covered reads. Independent misses are not counted as repeats.
        row.repeat=!this.record('missing/'+input.path);
      }else row.repeat=!this.record('error/'+this.host.digest(canonical([name,result.error,input])));
      return row;
    }
    const value=result.value,v=object(value)?value:{};
    if(this.changesProject(name) && (v.saved||v.changed||v.removed)){
      const targets=new Set([v.path,v.resource,input.path,input.resource,...filesOf(v).map(f=>f.path)]
        .filter((p):p is string=>typeof p==='string'));
      if(targets.size)for(const path of targets)this.files.delete(path);
      else this.files.clear();
      this.subjects.clear();this.known.clear();
      this.lastIssue=undefined;
      this.subjects.set(name,{tool:name,path:v.path??v.resource??null,saved:!!v.saved,verified:v.verified===true});
      row.progress=true;
      row.substantive=true;
    }else if(this.observeFacts({call,result,operation},row)){
      // Domain facts use declaration and revision identities, never cache flags,
      // request spelling or batch order to count evidence.
    }else if(kind==='read' && typeof v.snapshot==='string' && filesOf(v).every(f=>typeof f.hash==='string')){
      let added=false;
      for(const f of filesOf(v)){
        if(f.reused) row.reused++;
        const path=String(f.path),key=version(v,f);
        let fact=this.files.get(path);
        if(!fact || fact.version!==key){
          fact={path,version:key,hash:String(f.hash),length:Number(f.length??0),ranges:[],delivered:[],pieces:new Map()};
          this.files.set(path,fact);
          added=true;
        }
        if(f.sourceOffset!==undefined || typeof f.text!=='string'){
          added=this.record('lookup/'+key+this.host.digest(canonical(input)))||added;
          continue;
        }
        const start=Number(f.offset??0);
        if(add(fact.ranges,start,start+f.text.length)){
          added=true;
          fact.pieces.set(start,f.text);
        }
      }
      row.progress=added;row.repeat=!added;row.substantive=added;
      if(!added&&!v.incomplete)this.redundant.add(operation);
    }else if(kind==='listing' && typeof v.snapshot==='string'){
      // A changed filter alone is not a new index generation. Record actual
      // page advances for diagnostics and context compaction.
      const fresh=this.record('listing/'+this.host.digest(canonical([v.snapshot,input])));
      row.progress=this.directory!==v.snapshot || fresh && Number(input.offset)>0;
      this.directory=v.snapshot;
      row.repeat=!fresh;
    }else if(kind==='job'){
      const stdout=typeof v.stdout==='string'?v.stdout:'';
      const paths=Array.isArray(input.inputs)?input.inputs:[],staged=Array.isArray(v.output)&&v.output.length>0;
      // Evidence only. Never substitute one script for another or skip a review.
      row.cross=paths.some(p=>{
        const f=this.files.get(String(p));
        return f && [...f.pieces.values()].some(text=>text.length>=80 && stdout.includes(text));
      });
      const fresh=this.record('command/'+this.host.digest(canonical([paths,v.exitCode??null,stdout,v.stderr??null,v.output??null])));
      row.repeat=!fresh || row.cross;
      row.progress=fresh && (staged || input.background===true && v.state==='running');row.substantive=row.progress;
      if(!staged && v.verified===false && !this.record('failed-job/'+this.host.digest(canonical([paths,v.exitCode??null]))))row.repeat=true;
      if(!staged&&!fresh&&v.verified===true)this.redundant.add(operation);
      if(v.verified===false)this.lastIssue={tool:name,exitCode:v.exitCode??null,verified:false};
    }else if(polling || kind==='poll' && v.state==='running'){
      // A live external job can legitimately take many waits.
      row.progress=true;row.substantive=true;
    }else {
      const fresh=this.record(name+'/'+this.host.digest(canonical([input.path??input.resource??null,input.offset??input.cursor??null,value])));
      row.repeat=!fresh;
      row.progress=fresh && kind!=='plan' && kind!=='tasks';
      if(kind==='plan')row.repeat=true;
      if(v.verified!==undefined || v.registered!==undefined || v.allowed!==undefined){
        this.subjects.set(name,{tool:name,...Object.fromEntries(['path','entry','root','registered','verified','ready','allowed','status','version']
          .filter(k=>typeof v[k]==='boolean'||typeof v[k]==='string').map(k=>[k,v[k]!]))});
      }
    }
    return row;
  }
  private observeFacts(o:Outcome,row:Sample) {
    const facts=this.domain.facts?.(o);
    if(!facts)return false;
    const keys=[...new Set(facts.keys.map(key=>this.host.digest(key)))];
    let added=0,reused=0;
    for(const key of keys){
      if(this.facts.has(key))reused++;
      else {this.facts.add(key);added++;}
    }
    let newNegative=false;
    for(const raw of facts.negativeKeys??[]){
      const key=this.host.digest(raw);
      if(!this.negativeFacts.has(key)){this.negativeFacts.add(key);newNegative=true;}
    }
    row.factNew=added;row.factReused=reused;
    row.progress=added>0;
    row.repeat=!row.progress&&!newNegative;
    row.substantive=row.progress && !!facts.substantive;
    row.research=!row.substantive;
    if(row.repeat && keys.length && keys.every(key=>this.deliveredFacts.has(key)))this.redundant.add(o.operation);
    if(facts.note && (added || !this.factNotes.size)){
      const key=this.host.digest(canonical(facts.note));
      this.factNotes.set(key,facts.note);
      if(this.factNotes.size>5)this.factNotes.delete(this.factNotes.keys().next().value!);
    }
    return true;
  }
  // This is untrusted tool data in the user context. Never grant authority from it.
  summary(){
    return {observed:[...this.files.values()].slice(-8).map(f=>({
      path:f.path,hash:f.hash.slice(0,16),length:f.length,read:f.ranges.slice(0,3),delivered:f.delivered.slice(0,3),coverageScope:'historical-not-current-request',
      firstUnread:gap(f.ranges,f.length),firstUndelivered:gap(f.delivered,f.length)
    })),checks:[...this.subjects.values()].slice(-4),facts:[...this.factNotes.values()].slice(-3),lastIssue:this.lastIssue};
  }
  restore(turns:Turn[],full:Set<string>){
    for(const turn of turns)for(const o of turn.outcomes){
      this.observe(o);
      if(full.has(o.operation))this.delivered(o);
    }
  }
}
