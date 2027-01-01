import {canonical,object,type Dict} from './data';
import type {ToolDomain} from './domain';
import type {DigestHost} from './runtime';
import type {Outcome,RetainedSource,SourceContext,SourceRange} from './protocol';

// Only the native domain can project source fragments from successful host
// outcomes. The source must be exact normalized UTF-16, never an LSP candidate,
// command stdout, a guessed path, or an arbitrary model-supplied string.
export interface SourceFragment {
  path:string;resourceId?:string;hash:string;revision:number;dirty:boolean;
  length:number;offset:number;text:string;
}
type Segment={offset:number;text:string};
type FileIdentity=Omit<SourceFragment,'offset'|'text'>;
interface FileSource extends FileIdentity {
  version:string;
  key:string;
  pieces:Segment[];
  focus:SourceRange;
  serial:number;
  contested?:boolean;
}
const isInt=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n);
const end=(x:Segment)=>x.offset+x.text.length;
const identity=(f:FileIdentity)=>f.resourceId?'id/'+f.resourceId:'path/'+f.path;
const version=(f:FileIdentity)=>canonical([f.hash,f.revision,f.dirty,f.length]);
function valid(f:SourceFragment){
  return typeof f.path==='string'&&!!f.path&&
    (f.resourceId===undefined||typeof f.resourceId==='string'&&!!f.resourceId)&&
    /^[a-f0-9]{64}$/i.test(f.hash)&&isInt(f.revision)&&f.revision>=0&&typeof f.dirty==='boolean'&&
    isInt(f.length)&&f.length>=0&&isInt(f.offset)&&f.offset>=0&&typeof f.text==='string'&&end(f)<=f.length&&
    !/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(f.text);
}
function union(ranges:readonly SourceRange[]):SourceRange[]{
  const out:SourceRange[]=[];
  for(const [start,stop] of [...ranges].sort((a,b)=>a[0]-b[0])){
    if(stop<=start)continue;
    const last=out.at(-1);
    if(last&&start<=last[1])last[1]=Math.max(last[1],stop);
    else out.push([start,stop]);
  }
  return out;
}
const count=(ranges:readonly SourceRange[])=>ranges.reduce((n,[a,b])=>n+b-a,0);
const complete=(length:number,ranges:readonly SourceRange[])=>length===0 || ranges.length===1&&ranges[0]![0]===0&&ranges[0]![1]===length;
function firstGap(length:number,ranges:readonly SourceRange[]){
  const covered=ranges[0]?.[0]===0?ranges[0][1]:0;
  return covered<length?covered:null;
}
// Join adjacent and overlapping bytes only after proving their overlaps
// identical. A contradictory observation can never create synthetic source.
function combine(pieces:Segment[],fragment:Segment):Segment[]|undefined{
  if(!fragment.text)return pieces;
  const out:Segment[]=[];
  for(const piece of [...pieces,fragment].sort((a,b)=>a.offset-b.offset)){
    const last=out.at(-1);
    if(!last||piece.offset>end(last)){out.push({...piece});continue;}
    const overlap=Math.min(end(last)-piece.offset,piece.text.length);
    if(overlap>0&&last.text.slice(piece.offset-last.offset,piece.offset-last.offset+overlap)!==piece.text.slice(0,overlap))return;
    if(overlap<piece.text.length)last.text+=piece.text.slice(overlap);
  }
  return out;
}
function missing(pieces:readonly Segment[],covered:readonly SourceRange[]){
  const out:Segment[]=[];
  for(const piece of pieces){
    let at=piece.offset;
    for(const [start,stop] of covered){
      if(stop<=at)continue;
      if(start>=end(piece))break;
      if(start>at)out.push({offset:at,text:piece.text.slice(at-piece.offset,start-piece.offset)});
      at=Math.max(at,stop);
      if(at>=end(piece))break;
    }
    if(at<end(piece))out.push({offset:at,text:piece.text.slice(at-piece.offset)});
  }
  return out;
}
function clip(piece:Segment,amount:number,focus:SourceRange):Segment{
  if(amount>=piece.text.length)return piece;
  const middle=(focus[0]+focus[1])/2;
  let start=Math.max(0,Math.min(piece.text.length-amount,Math.floor(middle-piece.offset-amount/2)));
  let stop=start+amount;
  if(/[\udc00-\udfff]/.test(piece.text[start]??''))start++;
  if(/[\ud800-\udbff]/.test(piece.text[stop-1]??''))stop--;
  return {offset:piece.offset+start,text:piece.text.slice(start,Math.max(start,stop))};
}
const distance=(p:Segment,focus:SourceRange)=>Math.max(0,focus[0]-end(p),p.offset-focus[1]);

// This is per bound task and reconstructable from the real checkpoint
// outcomes. No additional file reads, persisted source cache, or authority.
export class SourceEvidence {
  private readonly files=new Map<string,FileSource>();
  private readonly paths=new Map<string,string>();
  private serial=0;
  constructor(private readonly host:DigestHost,private readonly changesProject:(name:string)=>boolean,
    private readonly domain:ToolDomain){}
  private remove(key:string){
    const file=this.files.get(key);
    if(file&&this.paths.get(file.path)===key)this.paths.delete(file.path);
    this.files.delete(key);
  }
  private keys(targets:string[]){
    return new Set(targets.flatMap(t=>[this.paths.get(t),this.files.has('id/'+t)?'id/'+t:undefined,
      this.files.has('path/'+t)?'path/'+t:undefined]).filter((k):k is string=>!!k));
  }
  // Explicit receipt targets only. A result that cannot identify its modified
  // resources invalidates the working set conservatively rather than claiming
  // its older version is still the current editor source.
  private targets(input:Dict,value?:Dict){
    const out=new Set<string>();
    const add=(v:unknown)=>{if(typeof v==='string'&&v)out.add(v);
      else if(object(v))for(const key of ['path','resourceId','resource','source','destination','from','to'])
        if(typeof v[key]==='string'&&v[key])out.add(v[key] as string);
    };
    for(const row of [input,value])if(row){
      for(const field of ['path','resourceId','resource'])add(row[field]);
      for(const field of ['paths','resources','files','companions','updated','removed','moves'])
        if(Array.isArray(row[field]))for(const item of row[field] as unknown[])add(item);
    }
    return [...out];
  }
  private invalidate(targets:string[],unknown=false){
    if(unknown&&!targets.length){this.files.clear();this.paths.clear();return;}
    for(const key of this.keys(targets))this.remove(key);
  }
  observe(o:Outcome){
    const {call,result}=o,targets=this.targets(call.input,result.ok&&object(result.value)?result.value:undefined);
    if(!result.ok){
      if((result.error==='conflict'||result.error==='not_found')&&
        (this.domain.observation(call.name)==='read'||this.domain.editableSource(call.name)))this.invalidate(targets);
      else for(const key of this.keys(targets)){const f=this.files.get(key);if(f)f.serial=++this.serial;}
      return;
    }
    if(this.changesProject(call.name)){
      this.invalidate(targets,true);
      return;
    }
    const fragments=this.domain.sourceFragments?.(o)??[];
    for(const fragment of fragments)if(valid(fragment))this.add(fragment);
    if(!fragments.length)for(const key of this.keys(targets)){const f=this.files.get(key);if(f)f.serial=++this.serial;}
  }
  private add(fragment:SourceFragment){
    const key=identity(fragment),stamp=version(fragment),alias=this.paths.get(fragment.path);
    // A virtual name may be reused by another owner; never merge on text/hash
    // alone. A trusted resource ID disambiguates the current path.
    if(alias&&alias!==key)this.remove(alias);
    let file=this.files.get(key);
    if(!file||file.version!==stamp){
      this.remove(key);
      const {offset,text,...meta}=fragment;
      file={...meta,key,version:stamp,pieces:[],focus:[offset,offset+text.length],serial:++this.serial};
      this.files.set(key,file);
    }else if(file.path!==fragment.path){
      if(this.paths.get(file.path)===key)this.paths.delete(file.path);
      file.path=fragment.path;
    }
    this.paths.set(file.path,key);
    file.serial=++this.serial;
    file.focus=[fragment.offset,end(fragment)];
    if(file.contested)return;
    const wasComplete=complete(file.length,file.pieces.map(p=>[p.offset,end(p)]));
    const pieces=combine(file.pieces,fragment);
    if(!pieces){file.contested=true;file.pieces=[];return;}
    if(!wasComplete&&complete(file.length,pieces.map(p=>[p.offset,end(p)]))&&
        this.host.digest(pieces.map(p=>p.text).join(''))!==file.hash){
      file.contested=true;file.pieces=[];return;
    }
    file.pieces=pieces;
  }
  private visible(outcomes:readonly Outcome[]){
    const result=new Map<string,SourceRange[]>();
    for(const outcome of outcomes)for(const fragment of this.domain.sourceFragments?.(outcome)??[]){
      if(!valid(fragment))continue;
      const key=identity(fragment),file=this.files.get(key);
      if(!file||file.contested||file.version!==version(fragment))continue;
      // The exact current request, rather than the historical delivery ledger,
      // determines whether this source range is actually visible.
      const previous=result.get(key)??[];
      result.set(key,union([...previous,[fragment.offset,end(fragment)]]));
    }
    return result;
  }
  project(operation:string,outcomes:readonly Outcome[],budget:number,charge:(context:SourceContext)=>number):SourceContext|undefined{
    if(budget<=0)return;
    const candidates=[...this.files.values()].filter(f=>!f.contested&&(f.pieces.length||f.length===0))
      .sort((a,b)=>b.serial-a.serial);
    if(!candidates.length)return;
    const visible=this.visible(outcomes),files:RetainedSource[]=[];
    const context=(list:RetainedSource[]=files):SourceContext=>({operation,unit:'normalized UTF-16',versionScope:'last-observed',
      omittedSources:candidates.length-list.length,files:list});
    // Each entry's escaped JSON contributes independently to the wire. Avoid
    // serializing all previously selected source repeatedly for long research
    // tasks. Charge one full token for each list delimiter (conservative).
    const emptyCharge=charge(context([]));
    const entryCharge=(v:RetainedSource)=>charge({...context([]),files:[v]})-emptyCharge;
    let entriesCharge=0;
    const base=(n:number)=>charge({...context([]),omittedSources:candidates.length-n});
    const total=()=>base(files.length)+entriesCharge+Math.max(0,files.length-1)*6;
    const fits=(v:RetainedSource,limit=budget)=>base(files.length+1)+entriesCharge+entryCharge(v)+files.length*6<=limit;
    const append=(v:RetainedSource)=>{entriesCharge+=entryCharge(v);files.push(v);};
    for(const [i,file] of candidates.entries()){
      if(total()+160>budget)break;
      const raw=visible.get(file.key)??[],known=file.pieces.map(p=>[p.offset,end(p)] as SourceRange);
      const build=(excerpts:Segment[]):RetainedSource=>{
        const current=union([...raw,...excerpts.map(p=>[p.offset,end(p)] as SourceRange)]);
        return {path:file.path,...(file.resourceId?{resourceId:file.resourceId}:{}),hash:file.hash,revision:file.revision,dirty:file.dirty,length:file.length,
          collectedRanges:known.slice(0,64),collectedRangeCount:known.length,collectedCharacters:count(known),
          visibleRanges:current.slice(0,64),visibleRangeCount:current.length,visibleCharacters:count(current),
          visibleComplete:complete(file.length,current),firstNotVisible:firstGap(file.length,current),
          excerpts:excerpts.slice().sort((a,b)=>a.offset-b.offset)};
      };
      const need=missing(file.pieces,raw).sort((a,b)=>distance(a,file.focus)-distance(b,file.focus));
      const all=build(need);
      if(fits(all)){append(all);continue;}
      // A very large active file should retain useful source close to the last
      // actual read, and leave room for other recently touched targets. This
      // is a presentation budget, not an execution or file-read limit.
      const used=total(),limit=i+1<candidates.length?used+Math.floor((budget-used)*.75):budget;
      const excerpts:Segment[]=[];
      if(!fits(build(excerpts),limit))continue;
      for(const piece of need){
        if(fits(build([...excerpts,piece]),limit)){excerpts.push(piece);continue;}
        let lo=0,hi=piece.text.length;
        while(lo<hi){
          const middle=Math.ceil((lo+hi)/2);
          if(fits(build([...excerpts,clip(piece,middle,file.focus)]),limit))lo=middle;
          else hi=middle-1;
        }
        const chosen=clip(piece,lo,file.focus);
        if(chosen.text)excerpts.push(chosen);
        break;
      }
      const view=build(excerpts);
      if((view.visibleCharacters||file.length===0)&&fits(view))append(view);
    }
    return files.length?context():undefined;
  }
}
