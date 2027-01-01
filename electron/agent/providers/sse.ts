import { streamBytes, streamFrameBytes, streamFrames } from '../core/budget';
import { alive, bytes, Fault } from '../core/data';

export type StreamBody = AsyncIterable<Uint8Array>;
export interface Frame {
  event: string;
  data: string;
  complete?:boolean;
}
// UTF-8/SSE decoder with explicit framing and independent aggregate/event limits.
// Incomplete final frames never trigger a tool.
export async function* sse(body: StreamBody, signal: AbortSignal, onFrame?:()=>void): AsyncGenerator<Frame> {
  const decode = new TextDecoder('utf-8', { fatal: true });
  let partial = '',
    partialBytes = 0,
    event = '',
    total = 0,
    frameSize = 0,
    frames = 0,
    hadCR = false;
  let lines: string[] = [];
  let format:'json'|'sse'|undefined;
  let envelope='';
  function invalid(at:'transport.utf8'|'transport.terminator',code:'protocol'|'incomplete'):never{
    throw new Fault(code).atProvider({stage:'decode',frame:{format:format??'sse',number:frames+1,
      bytes:format==='json'?total:frameSize+partialBytes,at,shape:'unparsed'}});
  }
  // Some proxies omit the blank separator between successive data records.
  // Adjacent JSON objects without a comma cannot be a single JSON document.
  // All other multiline data retains the standard newline join.
  function* dispatch():Generator<Frame>{
    const data=lines.join('\n');
    lines=[];
    if(!data.trim())return;
    if(++frames>streamFrames)throw new Fault('too_large',false,'model-stream-frames:'+frames);
    if(/^(?:ping|keepalive|keep-alive)$/i.test(event)&&/^(?:ping|pong|keep-?alive|\{\s*\})$/i.test(data.trim()))return;
    onFrame?.();
    yield {event,data};
  }
  function* append(value:string):Generator<Frame>{
    if(lines.at(-1)?.trimEnd().endsWith('}')&&/^\s*(?:\{|\[DONE\]\s*$)/.test(value))yield* dispatch();
    lines.push(value);
  }
  for await (const chunk of body) {
    alive(signal);
    if((total+=chunk.byteLength)>streamBytes)throw new Fault('too_large',false,'model-stream-bytes:'+total);
    let str: string;
    try {
      str = decode.decode(chunk, { stream: true });
    } catch {
      invalid('transport.utf8','protocol');
    }
    if (!str.length) continue;
    // Some proxies answer an SSE request with a whole JSON completion.
    // Detect the actual representation once, including on custom transports.
    if(!format){
      str=str.trimStart();
      if(!str)continue;
      format=str.startsWith('{')?'json':'sse';
    }
    if(format==='json'){
      if(total>streamFrameBytes)throw new Fault('too_large',false,'model-stream-frame:'+total);
      envelope+=str;
      continue;
    }
    if (hadCR && str.startsWith('\n')) str = str.slice(1);
    hadCR = str.endsWith('\r');
    // Scan only new bytes. Re-scanning the accumulated line on every
    // one-byte transfer used quadratic time at the frame boundary.
    const pieces = str.split(/\r\n?|\n/);
    const tail = pieces.pop()!;
    for (const piece of pieces) {
      const line = partial + piece;
      if((frameSize+=partialBytes+bytes(piece)+1)>streamFrameBytes)throw new Fault('too_large',false,'model-stream-frame:'+frameSize);
      partial = '';
      partialBytes = 0;
      if (line === '') {
        if(lines.length)yield* dispatch();
        event = '';
        frameSize = 0;
      } else if (!line.startsWith(':')) {
        const split = line.indexOf(':');
        const field = split === -1 ? line : line.slice(0, split);
        const value = split === -1 ? '' : line.slice(split + 1).replace(/^ /, '');
        if (field === 'event') event = value.trim();
        if (field === 'data') yield* append(value);
      }
    }
    partial += tail;
    partialBytes += bytes(tail);
    if(frameSize+partialBytes>streamFrameBytes)throw new Fault('too_large',false,'model-stream-frame:'+(frameSize+partialBytes));
  }
  try {
    decode.decode();
  } catch {
    invalid('transport.utf8','incomplete');
  }
  if(format==='json'){
    onFrame?.();
    yield {event:'',data:envelope,complete:true};
    return;
  }
  // A final delimiter may lack its trailing blank line. Never flush a
  // truncated data or tool fragment as a completed event.
  if(partial.startsWith('data:')){yield* append(partial.slice(5).trimStart());partial='';}
  if(!partial && lines.join('\n').trim()==='[DONE]'){
    yield* dispatch();
    return;
  }
  if(partial.trim()||lines.some(s=>s.trim())||event)invalid('transport.terminator','incomplete');
}
