import {bytes,Fault,object,type Dict,type ProviderDiagnostic,type ToolCallIssue} from '../core/data';
import type {Frame} from './sse';

// Keep a single reference while decoding. Only fixed field names, types,
// array counts and positions cross the boundary into checkpoints or logs.
export class FrameTrace {
  number=0;
  at='transport';
  frame?:Frame;
  parsed?:Dict;
  origin?:NonNullable<ProviderDiagnostic['frame']>;
  private frameBytes?:number;

  async *observe(source:AsyncIterable<Frame>){
    for await(const frame of source){
      this.number++;
      this.frame=frame;
      this.at='envelope';
      this.callIndex=0;
      this.frameBytes=undefined;
      this.parsed=undefined;
      yield frame;
      this.frame=undefined;
      this.parsed=undefined;
      this.at='transport';
    }
    this.at='completion';
  }

  reject(issue:ToolCallIssue):never{
    const error=new Fault('protocol');
    this.fault(error,issue);
    throw error;
  }

  fault(error:unknown,toolIssue?:ToolCallIssue){
    if(!(error instanceof Fault)||error.provider||
       !['protocol','invalid_json','incomplete','unsupported'].includes(error.code))return;
    error.atProvider({stage:'decode',frame:{...(this.origin??this.snapshot()),at:this.at,
      ...(toolIssue?{toolIssue}:{}),
      ...(error.jsonOffset===undefined?{}:{jsonOffset:error.jsonOffset})}});
  }

  snapshot():NonNullable<ProviderDiagnostic['frame']>{
    const parts:string[]=[];
    const fields=(prefix:string,v:unknown,keys:string)=>{
      if(!object(v))return;
      for(const key of keys.split(' ')){
        if(!Object.hasOwn(v,key))continue;
        const value=v[key];
        const type=value===null?'null':Array.isArray(value)?'array('+value.length+')':typeof value;
        parts.push(prefix+key+'='+type);
      }
    };
    const value=this.parsed;
    fields('',value,'type choices usage output content error delta message status index content_block output_index item part response');
    fields('block.',value?.content_block,'type id name input');
    fields('item.',value?.item,'type id call_id name arguments');
    fields('delta.',value?.delta,'type partial_json stop_reason');
    const choice=Array.isArray(value?.choices)?value.choices[0]:undefined;
    fields('choice.',choice,'index delta message finish_reason');
    const delta=object(choice)?choice.delta??choice.message:undefined;
    fields('delta.',delta,'role content tool_calls function_call');
    const calls=object(delta)&&Array.isArray(delta.tool_calls)?delta.tool_calls:[];
    const call=calls[this.callIndex];
    fields('call.',call,'index id type function');
    fields('function.',object(call)?call.function:undefined,'name arguments');
    fields('usage.',value?.usage,'prompt_tokens completion_tokens input_tokens output_tokens');
    const frame=this.frame;
    return {
      format:frame?.complete?'json':'sse',number:frame?this.number:this.number+1,
      bytes:frame?(this.frameBytes??=bytes(frame.data)):0,at:this.at,
      ...(frame?.complete&&calls.length>1?{batchSize:calls.length}:{}),
      shape:parts.join(' ').slice(0,640)||(value?'object':frame?'unparsed':'absent')
    };
  }
  callIndex=0;
}
