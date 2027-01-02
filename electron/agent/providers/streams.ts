import {ChatCalls} from './chatCalls';
import {FrameTrace} from './streamDiagnostics';
import { bytes, check, fail, Fault, object, record, type Dict } from '../core/data';
import type { ModelEvent, Usage } from '../core/protocol';
import type { Frame } from './sse';
import { picture } from './image';
import { streamFrameBytes, toolInputBytes } from '../core/budget';
import { providerFailure, stopFailure } from './errors';
import type { Vendor } from './wire';
import type { Continuation } from './effort';

type Source = AsyncIterable<Frame>;
type Events = AsyncGenerator<ModelEvent>;
function str(v: unknown): string {
  check(typeof v === 'string', 'protocol');
  return v;
}
function index(v: unknown) {
  check(typeof v === 'number' && Number.isSafeInteger(v) && v >= 0, 'protocol');
  return v;
}
function json(frame: Frame, withImages: boolean,trace:FrameTrace) {
  trace.at='envelope';
  let value:Dict;
  try { value=record(frame.data,streamFrameBytes); }
  catch(e){
    if(frame.event==='error')throw providerFailure(frame.data,withImages);
    throw e;
  }
  trace.parsed=value;
  if (value.error || value.type === 'error' || frame.event === 'error') throw providerFailure(value,withImages);
  trace.at='event';
  check(!frame.event || frame.event === 'message' || frame.event === value.type ||
    (Array.isArray(value.choices)&&['completion','chunk','chat.completion.chunk'].includes(frame.event)), 'protocol');
  return value;
}
function checkStop(reason:unknown,withCalls=false) {
  const failure=stopFailure(reason);
  if(failure?.code==='output_limit' && withCalls)
    throw new Fault('output_limit',false,'model-partial-call').atProvider(failure.provider!);
  if(failure)throw failure;
}
class CallPart {
  raw = '';
  size = 0;
  done = false;
  constructor(
    readonly id: string,
    readonly name: string
  ) {
    check(id.length > 0 && id.length <= 128 && name.length > 0 && name.length <= 64, 'protocol');
  }
  append(s: string) {
    this.size += bytes(s);
    check(!this.done,'protocol');
    if(this.size>toolInputBytes)throw new Fault('too_large',false,'model-tool-input-limit:'+this.name+':'+this.size);
    this.raw += s;
  }
  finish(expected?: string): ModelEvent {
    check(!this.done, 'protocol');
    if (expected !== undefined) check(this.raw === expected, 'protocol');
    this.done = true;
    return { type: 'call', call: { id: this.id, name: this.name, input: record(this.raw, toolInputBytes) } };
  }
}

function counter(v:unknown){
  return typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:undefined;
}
function usageOf(input:unknown,output:unknown,cached:unknown):Usage|undefined{
  const a=counter(input),b=counter(output);
  return a===undefined||b===undefined?undefined:{input:a,output:b,cached:counter(cached)??0};
}

async function* chatCompletions(source:Source,withImages:boolean,state:Continuation,trace:FrameTrace,
    advertised?:ReadonlySet<string>,singleTool=false):Events{
  const calls=new ChatCalls(trace,advertised);
  let finish='',done=false,visible=false,usage:Usage|undefined;
  for await(const frame of source){
    const raw=frame.data.trim();
    if(!raw)continue;
    trace.at='completion';
    check(!done,'protocol');
    if(raw==='[DONE]'&&frame.event!=='error'){done=true;continue;}
    const x=json(frame,withImages,trace);
    if(!frame.complete&&(x.type==='ping'||x.type==='keepalive')&&x.choices==null&&x.code==null)continue;
    if(!Array.isArray(x.choices)&&x.code!=null&&typeof x.message==='string')throw providerFailure(x,withImages);
    if(object(x.usage)){
      const u=x.usage;
      usage=usageOf(u.prompt_tokens,u.completion_tokens,u.prompt_cache_hit_tokens??
        (object(u.prompt_tokens_details)?u.prompt_tokens_details.cached_tokens:undefined))??usage;
    }
    trace.at='choices';
    if(x.choices==null&&object(x.usage)&&!frame.complete)continue;
    check(Array.isArray(x.choices)&&x.choices.length<=1,'protocol');
    if(!x.choices.length){check(!frame.complete,'protocol');continue;}
    const c=x.choices[0]!;
    trace.at='choice.index';
    check(object(c)&&(c.index==null||c.index===0||c.index==='0'),'protocol');
    if(c.error)throw providerFailure(c.error,withImages);
    const reason=c.finish_reason;
    const payload=c.delta??c.message;
    checkStop(reason,calls.size>0||object(payload)&&Array.isArray(payload.tool_calls));
    if(object(c.delta)&&c.delta.refusal||object(c.message)&&c.message.refusal)checkStop('refusal');
    trace.at='choice.delta';
    check(!finish&&!(c.delta!=null&&c.message!=null),'protocol');
    const d=payload??(reason!=null?{}:null);
    check(object(d),'protocol');
    if(d.error)throw providerFailure(d.error,withImages);
    check(!d.function_call,'unsupported');
    trace.at='delta.reasoning';
    if(d.reasoning_content!=null){
      const chunk=str(d.reasoning_content);
      state.chat=(state.chat??'')+chunk;
      if(chunk)yield {type:'thinking',text:chunk};
    }else if(typeof d.reasoning==='string'&&d.reasoning)yield {type:'thinking',text:d.reasoning};
    trace.at='delta.images';
    if(d.images!=null){
      check(Array.isArray(d.images)&&d.images.length<=1,'unsupported');
      for(const image of d.images){
        check(object(image)&&image.type==='image_url'&&object(image.image_url),'protocol');
        visible=true;
        yield {type:'picture',image:picture(image.image_url.url)};
      }
    }
    trace.at='delta.content';
    if(Array.isArray(d.content)){
      for(const part of d.content){
        if(object(part)&&part.type==='refusal')checkStop('refusal');
        check(object(part)&&part.type==='text','unsupported');
        const text=str(part.text);
        visible||=!!text.trim();
        yield {type:'text',text};
      }
    }else if(d.content!=null){
      const text=str(d.content);
      visible||=!!text.trim();
      yield {type:'text',text};
    }
    if(d.tool_calls!=null)calls.add(d.tool_calls,!!frame.complete && payload===c.message,singleTool);
    trace.at='choice.finish_reason';
    if(reason!=null){
      finish=str(reason);
      if(finish)check(finish==='stop'||finish==='tool_calls'&&calls.size>0,'incomplete');
    }
    if(frame.complete){
      check(object(c.message)&&finish&&(visible||calls.size),'incomplete');
      done=true;
    }
  }
  // Text may end with a stop reason or the SSE sentinel. Tool batches
  // require both, even when all arguments already look complete.
  check(calls.size?done&&!!finish:visible&&(done||finish==='stop'),'incomplete');
  for(const call of calls.finish())yield {type:'call',call};
  yield {type:'end',usage};
}

function messageUsage(u:Dict){
  const cached=counter(u.cache_read_input_tokens)??0;
  const input=counter(u.input_tokens);
  return usageOf(input===undefined?undefined:input+cached+(counter(u.cache_creation_input_tokens)??0),u.output_tokens,cached);
}
function responseUsage(u:unknown){
  if(object(u))return usageOf(u.input_tokens,u.output_tokens,
    object(u.input_tokens_details)?u.input_tokens_details.cached_tokens:0);
}

// Complete responses share the event collector, argument parser, continuation
// handling, authorization and byte limits used for streaming requests.
function* completeMessage(x:Dict,state:Continuation,trace:FrameTrace):Generator<ModelEvent>{
  trace.at='message.stop_reason';
  checkStop(x.stop_reason);
  check(x.type==='message'&&x.role==='assistant'&&Array.isArray(x.content),'protocol');
  const calls:CallPart[]=[];
  for(const [i,b] of x.content.entries()){
    trace.at='message.content['+i+']';
    check(object(b),'protocol');
    if(b.type==='text')yield {type:'text',text:str(b.text)};
    else if(b.type==='thinking'){
      const thinking=str(b.thinking);
      (state.blocks??=[]).push({type:'thinking',thinking,signature:str(b.signature??'')});
      if(thinking)yield {type:'thinking',text:thinking};
    }else if(b.type==='redacted_thinking'){
      (state.blocks??=[]).push({type:'redacted_thinking',data:str(b.data)});
    }else if(b.type==='tool_use'){
      check(object(b.input),'protocol');
      const part=new CallPart(str(b.id),str(b.name));
      part.append(JSON.stringify(b.input));
      calls.push(part);
    }else fail('unsupported');
  }
  trace.at='message.stop_reason';
  check(x.stop_reason===(calls.length?'tool_use':'end_turn'),'incomplete');
  for(const part of calls)yield part.finish();
  yield {type:'end',usage:object(x.usage)?messageUsage(x.usage):undefined};
}

function* completeResponse(x:Dict,state:Continuation,trace:FrameTrace):Generator<ModelEvent>{
  trace.at='response.status';
  if(object(x.incomplete_details))checkStop(x.incomplete_details.reason);
  check(x.status==='completed'&&Array.isArray(x.output),'incomplete');
  const ids=new Set<string>();
  for(const [i,item] of x.output.entries()){
    trace.at='response.output['+i+']';
    check(object(item)&&typeof item.id==='string'&&!!item.id&&item.id.length<=128&&!ids.has(item.id),'protocol');
    ids.add(item.id);
    check(item.status==null||item.status==='completed','incomplete');
    if(item.type==='function_call'){
      const part=new CallPart(str(item.call_id),str(item.name));
      part.append(str(item.arguments));
      yield part.finish();
    }else if(item.type==='message'){
      check(item.role==='assistant'&&Array.isArray(item.content),'protocol');
      for(const part of item.content){
        if(object(part)&&part.type==='refusal')checkStop('refusal');
        check(object(part)&&part.type==='output_text','unsupported');
        yield {type:'text',text:str(part.text)};
      }
    }else if(item.type==='reasoning'){
      if(item.encrypted_content)(state.encrypted??=[]).push({id:item.id,encrypted_content:str(item.encrypted_content)});
      if(Array.isArray(item.summary))for(const summary of item.summary){
        if(object(summary)&&summary.type==='summary_text')yield {type:'thinking',text:str(summary.text)};
      }
    }else fail('unsupported');
  }
  yield {type:'end',usage:responseUsage(x.usage)};
}

async function* anthropic(source: Source, withImages: boolean, state: Continuation, trace:FrameTrace): Events {
  let started = false,
    stopped = false,
    finish = '',
    next = 0,
    calls = 0;
  let emptyInput=false;
  let active: CallPart | 'text' | 'thinking' | 'redacted_thinking' | undefined;
  let usage: Usage | undefined;
  for await (const frame of source) {
    if(stopped&&frame.event!=='error'&&frame.data.trim()==='[DONE]')continue;
    const x = json(frame,withImages,trace);
    if(frame.complete){yield* completeMessage(x,state,trace);return;}
    trace.at='message.event';
    if (x.type === 'ping') continue;
    check(!stopped, 'protocol');
    if (x.type === 'message_start') {
      check(!started && object(x.message), 'protocol');
      started = true;
      const u = x.message.usage;
      if(object(u))usage=messageUsage({...u,output_tokens:u.output_tokens??0});
      continue;
    }
    check(started, 'protocol');
    switch (x.type) {
      case 'content_block_start': {
        trace.at='message.content_block_start';
        check(!active && !finish && index(x.index??next) === next && object(x.content_block), 'protocol');
        const b = x.content_block;
        if (b.type === 'tool_use') {
          trace.at='message.tool_use';
          check(b.input==null||object(b.input),'protocol');
          calls++;
          active = new CallPart(str(b.id), str(b.name));
          emptyInput=object(b.input)&&!Object.keys(b.input).length;
          if(b.input&&!emptyInput)active.append(JSON.stringify(b.input));
        } else if (b.type === 'thinking' || b.type === 'redacted_thinking') {
          active = b.type;
          const initial = b.type === 'thinking' ? str(b.thinking ?? '') : '';
          (state.blocks ??= []).push(b.type === 'thinking'
            ? { type: b.type, thinking: initial, signature: str(b.signature ?? '') }
            : { type: b.type, data: str(b.data) });
          if (initial) yield { type: 'thinking', text: initial };
        } else {
          check(b.type === 'text', 'unsupported');
          active = 'text';
          if (b.text) yield { type: 'text', text: str(b.text) };
        }
        break;
      }
      case 'content_block_delta': {
        trace.at='message.content_block_delta';
        check(active && index(x.index??next) === next && object(x.delta), 'protocol');
        if (active === 'thinking') {
          const block = state.blocks?.at(-1);
          check(block?.type === 'thinking', 'protocol');
          if (x.delta.type === 'thinking_delta') {
            const chunk = str(x.delta.thinking);
            block.thinking += chunk;
            if (chunk) yield { type: 'thinking', text: chunk };
          } else {
            check(x.delta.type === 'signature_delta', 'protocol');
            block.signature += str(x.delta.signature);
          }
        } else if (active === 'text') {
          check(x.delta.type === 'text_delta', 'unsupported');
          yield { type: 'text', text: str(x.delta.text) };
        } else {
          check(active instanceof CallPart && x.delta.type === 'input_json_delta', 'protocol');
          active.append(str(x.delta.partial_json));
        }
        break;
      }
      case 'content_block_stop':
        trace.at='message.content_block_stop';
        check(active && index(x.index??next) === next, 'protocol');
        next++;
        if (active instanceof CallPart) {
          if(!active.raw&&emptyInput)active.append('{}');
          yield active.finish();
        }
        active = undefined;
        break;
      case 'message_delta':
        check(!active && object(x.delta) && !finish, 'protocol');
        checkStop(x.delta.stop_reason,calls>0);
        if (x.delta.stop_reason) finish = str(x.delta.stop_reason);
        if (object(x.usage) && usage) usage.output = counter(x.usage.output_tokens)??usage.output;
        break;
      case 'message_stop':
        check(!active, 'incomplete');
        stopped = true;
        break;
      default:
        fail('unsupported');
    }
  }
  check(stopped && finish === (calls ? 'tool_use' : 'end_turn'), 'incomplete');
  yield { type: 'end', usage };
}

// A provisional fragment never establishes successful output. Track each
// ordinary message through part, item and final response manifests as well
// as checking the function call manifests below.
class MessagePart {
  closed = false;
  readonly complete: string[] = [];
  active?: { text: string; done: boolean };
  constructor(readonly id: string) {
    check(id.length > 0 && id.length <= 128, 'protocol');
  }
  append(event: Dict): string | undefined {
    check(
      !this.closed && event.item_id === this.id && index(event.content_index) === this.complete.length,
      'protocol'
    );
    const part = event.part;
    if (event.type === 'response.content_part.added') {
      check(!this.active && object(part) && part.type === 'output_text', 'unsupported');
      const text = str(part.text);
      this.active = { text, done: false };
      return text;
    }
    const current = this.active;
    check(current, 'protocol');
    if (event.type === 'response.output_text.delta') {
      check(!current.done, 'protocol');
      const d = str(event.delta);
      current.text += d;
      return d;
    }
    if (event.type === 'response.output_text.done') {
      check(!current.done && event.text === current.text, 'protocol');
      current.done = true;
      return;
    }
    check(current.done && object(part) && part.type === 'output_text' && part.text === current.text, 'protocol');
    this.complete.push(current.text);
    this.active = undefined;
  }
  verify(item: Dict) {
    check(
      item.id === this.id &&
        item.role === 'assistant' &&
        !this.active &&
        this.complete.length > 0 &&
        (item.status === undefined || item.status === 'completed') &&
        Array.isArray(item.content) &&
        item.content.length === this.complete.length,
      'incomplete'
    );
    for (const [n, p] of item.content.entries())
      check(object(p) && p.type === 'output_text' && p.text === this.complete[n], 'protocol');
  }
}

async function* openai(source: Source, withImages: boolean, state: Continuation, trace:FrameTrace): Events {
  const reasoning = new Map<number, { id: string; closed: boolean; encrypted?: string }>();
  const messages = new Map<number, MessagePart>(),
    itemIds = new Set<string>();
  const calls = new Map<number, { item: string; call: CallPart; closed: boolean }>();
  let completed = false,
    usage: Usage | undefined;
  const match = (i: number, item: Dict) => {
    const part = calls.get(i);
    check(
      part &&
        part.item === item.id &&
        part.call.id === item.call_id &&
        part.call.name === item.name &&
        part.call.raw === item.arguments &&
        part.call.done &&
        (item.status === undefined || item.status === 'completed'),
      'protocol'
    );
    return part;
  };
  for await (const frame of source) {
    if(completed&&frame.event!=='error'&&frame.data.trim()==='[DONE]')continue;
    check(!completed, 'protocol');
    const x = json(frame,withImages,trace);
    if(frame.complete){yield* completeResponse(x,state,trace);return;}
    trace.at='response.event';
    if(x.type==='response.refusal.delta'||x.type==='response.refusal.done'||object(x.part)&&x.part.type==='refusal')
      checkStop('refusal');
    const refused=(item:unknown)=>object(item)&&Array.isArray(item.content)&&
      item.content.some(part=>object(part)&&part.type==='refusal');
    if(refused(x.item)||object(x.response)&&Array.isArray(x.response.output)&&x.response.output.some(refused))
      checkStop('refusal');
    switch (x.type) {
      case 'response.created':
      case 'response.in_progress':
        break;
      case 'response.reasoning_summary_part.added':
      case 'response.reasoning_summary_part.done':
      case 'response.reasoning_summary_text.delta':
      case 'response.reasoning_summary_text.done':
      case 'response.reasoning_text.delta':
      case 'response.reasoning_text.done': {
        const part = reasoning.get(index(x.output_index));
        check(part && !part.closed && part.id === x.item_id, 'protocol');
        if (x.type === 'response.reasoning_summary_text.delta' || x.type === 'response.reasoning_text.delta') {
          const chunk = str(x.delta);
          if (chunk) yield { type: 'thinking', text: chunk };
        }
        break;
      }
      case 'response.content_part.added':
      case 'response.content_part.done':
      case 'response.output_text.done':
      case 'response.output_text.delta': {
        const message = messages.get(index(x.output_index));
        check(message, 'protocol');
        const text = message.append(x);
        if (text) yield { type: 'text', text };
        break;
      }
      case 'response.output_item.added': {
        check(object(x.item), 'protocol');
        const item = x.item;
        const i = index(x.output_index),
          id = str(item.id);
        check(!itemIds.has(id) && i === itemIds.size && id.length > 0 && id.length <= 128, 'protocol');
        itemIds.add(id);
        if (item.type === 'reasoning') {
          reasoning.set(i, { id, closed: false });
          break;
        }
        if (item.type === 'message') {
          check(item.role === 'assistant' && Array.isArray(item.content) && !item.content.length, 'protocol');
          messages.set(i, new MessagePart(id));
          break;
        }
        check(item.type === 'function_call', 'unsupported');
        check(!calls.has(i), 'protocol');
        const call = new CallPart(str(item.call_id), str(item.name));
        call.append(str(item.arguments ?? ''));
        calls.set(i, { item: str(item.id), call, closed: false });
        break;
      }
      case 'response.function_call_arguments.delta':
      case 'response.function_call_arguments.done': {
        const part = calls.get(index(x.output_index));
        check(part && part.item === x.item_id, 'protocol');
        if (x.type.endsWith('.delta')) part.call.append(str(x.delta));
        else yield part.call.finish(str(x.arguments));
        break;
      }
      case 'response.output_item.done': {
        check(object(x.item), 'protocol');
        if (x.item.type === 'reasoning') {
          const part = reasoning.get(index(x.output_index));
          check(part && !part.closed && part.id === x.item.id, 'protocol');
          part.closed = true;
          if (x.item.encrypted_content != null) part.encrypted = str(x.item.encrypted_content);
          break;
        }
        if (x.item.type === 'message') {
          const message = messages.get(index(x.output_index));
          check(message && !message.closed, 'protocol');
          message.verify(x.item);
          message.closed = true;
          break;
        }
        check(x.item.type === 'function_call', 'unsupported');
        const part = match(index(x.output_index), x.item);
        check(!part.closed, 'protocol');
        part.closed = true;
        break;
      }
      case 'response.completed': {
        const r = x.response;
        check(object(r) && r.status === 'completed' && Array.isArray(r.output), 'incomplete');
        check(r.output.length === itemIds.size, 'incomplete');
        let n = 0;
        for (const [i, item] of r.output.entries()) {
          check(object(item), 'protocol');
          if (item.type === 'reasoning') {
            const part = reasoning.get(i);
            check(part?.closed && part.id === item.id && (item.encrypted_content ?? undefined) === part.encrypted, 'protocol');
            if (part.encrypted) (state.encrypted ??= []).push({ id: part.id, encrypted_content: part.encrypted });
            continue;
          }
          if (item.type === 'message') {
            const message = messages.get(i);
            check(message?.closed, 'incomplete');
            message.verify(item);
            continue;
          }
          check(item.type === 'function_call' && match(i, item).closed, 'protocol');
          n++;
        }
        check(n === calls.size, 'incomplete');
        usage=responseUsage(r.usage);
        completed = true;
        break;
      }
      case 'response.incomplete':
        if(object(x.response)&&object(x.response.incomplete_details))checkStop(x.response.incomplete_details.reason,calls.size>0);
        fail('incomplete');
        break;
      case 'response.failed':
        throw providerFailure(x.response,withImages);
        break;
      default:
        fail('unsupported');
    }
  }
  check(completed, 'incomplete');
  yield { type: 'end', usage };
}
export async function* decode(vendor:Vendor,frames:Source,withImages=false,state:Continuation={call:''},
    advertised?:ReadonlySet<string>,singleTool=false):Events{
  const trace=new FrameTrace();
  const source=trace.observe(frames);
  try{
    if(vendor==='openai')yield* openai(source,withImages,state,trace);
    else if(vendor==='anthropic')yield* anthropic(source,withImages,state,trace);
    else yield* chatCompletions(source,withImages,state,trace,advertised,singleTool);
  }catch(error){
    trace.fault(error);
    throw error;
  }
}
