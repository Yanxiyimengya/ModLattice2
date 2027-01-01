import {bytes,check,Fault,object,record,validName,type Dict} from '../core/data';
import {toolInputBytes} from '../core/budget';
import type {Call} from '../core/protocol';
import type {FrameTrace} from './streamDiagnostics';

interface Part {
  id:string;
  name:string;
  raw:string;
  size:number;
  structured:boolean;
  origin?:ReturnType<FrameTrace['snapshot']>;
  argumentsOrigin?:ReturnType<FrameTrace['snapshot']>;
}
function optional(value:unknown){
  if(value==null)return '';
  check(typeof value==='string','protocol');
  return value;
}

// One assembler per response. Never use the most recent call as an implicit
// destination when parallel calls are open.
export class ChatCalls {
  private readonly parts=new Map<number,Part>();
  private readonly ids=new Map<string,number>();
  constructor(private trace:FrameTrace,private advertised?:ReadonlySet<string>){}
  get size(){return this.parts.size;}

  add(list:unknown){
    this.trace.at='delta.tool_calls';
    check(Array.isArray(list),'protocol');
    const first=this.size===0;
    for(const [position,raw] of list.entries()){
      this.trace.callIndex=position;
      this.trace.at='tool['+position+']';
      check(object(raw)&&(raw.type==null||raw.type==='function'),'protocol');
      const id=optional(raw.id);
      const known=id?this.ids.get(id):undefined;
      this.trace.at='tool['+position+'].index';
      let slot=raw.index;
      if(typeof slot==='string'&&/^(0|[1-9]\d{0,6})$/.test(slot))slot=Number(slot);
      if(slot==null){
        if(known!==undefined)slot=known;
        else if(first){check(!this.parts.has(position),'protocol');slot=position;}
        else if(this.size===1&&list.length===1){
          const [key,only]=this.parts.entries().next().value!;
          slot=!id||!only.id||only.id===id?key:this.size;
        }else{
          // A new named call may arrive alone without an index. Anonymous
          // continuations cannot be associated by array order across frames.
          check(id&&this.ids.size===this.size,'protocol');
          slot=this.size;
        }
      }
      check(typeof slot==='number'&&Number.isSafeInteger(slot)&&slot>=0,'protocol');
      const p:Part=this.parts.get(slot)??{id:'',name:'',raw:'',size:0,structured:false};
      this.trace.at='tool['+position+'].id';
      check(id.length<=128&&(known===undefined||known===slot)&&(!id||!p.id||id===p.id),'protocol');
      if(id){p.id=id;this.ids.set(id,slot);}
      this.parts.set(slot,p);
      p.origin=this.trace.snapshot();
      this.trace.at='tool['+position+'].function';
      if(raw.function==null){check(!!id||raw.index!=null||raw.type==='function','protocol');continue;}
      check(object(raw.function),'protocol');
      const fn:Dict=raw.function;
      this.trace.at='tool['+position+'].name';
      const name=optional(fn.name);
      if(name&&p.name!==name){
        // A prefix may be followed by its complete spelling or a suffix.
        // Do not reinterpret two independently advertised names as fragments.
        const combined=name.startsWith(p.name)?name:p.name+name;
        if(p.name&&this.advertised?.size){
          check(!this.advertised.has(p.name)&&[...this.advertised].some(tool=>tool.startsWith(combined)),'protocol');
        }
        p.name=combined;
        check(p.name.length<=64,'protocol');
      }
      this.trace.at='tool['+position+'].arguments';
      if(fn.arguments==null||fn.arguments==='')continue;
      p.argumentsOrigin=p.origin;
      const structured=object(fn.arguments);
      check(!p.structured&&(!structured||!p.raw),'protocol');
      const chunk=structured?JSON.stringify(fn.arguments):optional(fn.arguments);
      p.size+=bytes(chunk);
      if(p.size>toolInputBytes)throw new Fault('too_large',false,'model-tool-input-limit:'+(validName(p.name)?p.name:'')+':'+p.size);
      p.raw+=chunk;
      p.structured=structured;
    }
  }

  finish():Call[]{
    const calls:Call[]=[];
    for(let i=0;i<this.size;i++){
      this.trace.at='tool['+i+'].index';
      const p=this.parts.get(i);
      this.trace.origin=(p??this.parts.values().next().value)?.origin;
      check(p,'protocol');
      this.trace.at='tool['+i+'].id';
      check(/^[\w.:-]{1,128}$/.test(p.id),'protocol');
      this.trace.at='tool['+i+'].name';
      check(validName(p.name),'protocol');
      this.trace.at='tool['+i+'].arguments';
      this.trace.origin=p.argumentsOrigin??p.origin;
      calls.push({id:p.id,name:p.name,input:record(p.raw,toolInputBytes)});
    }
    this.trace.origin=undefined;
    return calls;
  }
}
