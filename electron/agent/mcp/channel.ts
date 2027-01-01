import type { Readable, Writable } from 'node:stream';
import { bytes, check, codeOf, Fault, record, type Dict } from '../core/data';

const maxLine = 256 * 1024;
// Large replies are opt-in for connected services. Keep editor peer pipes
// and outbound requests on the smaller limit.
export const serviceBytes=16*1024*1024;
export interface Channel {
  listen(receive:(message:Dict)=>void,closed:(err:Fault)=>void):void;
  send(message:Dict):void|Promise<void>;
  negotiated?(version:string):void;
  close(err?:Fault):void;
}
// A private pair of already connected streams. No process launch, config lookup,
// URL resolution or credential forwarding occurs in the channel or MCP client.
export class Lines {
  readonly #decoder = new TextDecoder('utf-8', { fatal: true });
  #partial:Buffer[]=[];
  #length=0;
  #ended = false;
  #receive?: (message: Dict) => void;
  #closed?: (err: Fault) => void;
  constructor(
    private readonly input: Readable,
    private readonly output: Writable,
    private readonly release?:()=>void,
    private readonly inbound=maxLine
  ) {}
  listen(receive: (message: Dict) => void, closed: (err: Fault) => void) {
    check(!this.#receive && !this.#ended, 'not_ready');
    this.#receive = receive;
    this.#closed = closed;
    // A half-closed pipe cannot deliver receipts. Reject pending requests
    // and stop live reads instead of waiting for their per-call deadline.
    this.output.once('error', this.#error);
    this.output.once('close', this.#end);
    this.output.once('finish', this.#end);
    this.input.once('error', this.#error);
    this.input.once('end', this.#end);
    this.input.once('close', this.#end);
    this.input.on('data', this.#data);
  }
  send(message: Dict) {
    check(!this.#ended && this.output.writable, 'incomplete');
    const line = JSON.stringify(message);
    check(bytes(line) <= maxLine && this.output.writableLength <= 2 * maxLine, 'too_large');
    this.output.write(line + '\n');
  }
  #data = (chunk: Buffer) => {
    if (this.#ended) return;
    try {
      check(chunk instanceof Uint8Array && chunk.length <= 2 * this.inbound, 'protocol');
      for(let offset=0;offset<chunk.length;){
        if (this.#ended) break;
        const newline=chunk.indexOf(10,offset),end=newline<0?chunk.length:newline;
        this.#length+=end-offset;
        check(this.#length<=this.inbound,'too_large');
        if(end!==offset)this.#partial.push(chunk.subarray(offset,end));
        if(newline<0)break;
        const line=this.#decoder.decode(Buffer.concat(this.#partial,this.#length));
        this.#partial=[];this.#length=0;offset=newline+1;
        const packet = record(line, this.inbound);
        check(packet.jsonrpc === '2.0', 'protocol');
        this.#receive!(packet);
      }
    } catch (e) {
      this.close(new Fault(codeOf(e, 'protocol')));
    }
  };
  #end = () => this.close(new Fault('incomplete'));
  #error = () => this.close(new Fault('protocol'));
  close(err = new Fault('interrupted')) {
    if (this.#ended) return;
    this.#ended = true;
    this.#partial=[];
    this.output.off('close', this.#end);
    this.output.off('finish', this.#end);
    this.input.off('data', this.#data);
    this.input.off('end', this.#end);
    this.input.off('close', this.#end);
    this.input.pause();
    if (!this.output.writableEnded && this.output.writable) this.output.end();
    this.release?.();
    this.#closed?.(err);
  }
}

export const modern = '2026-07-28';
export const classic = '2025-11-25';
export type Revision = typeof modern | typeof classic;
export const metaVersion = 'io.modelcontextprotocol/protocolVersion';
export const metaCapabilities = 'io.modelcontextprotocol/clientCapabilities';
export const metaClient = 'io.modelcontextprotocol/clientInfo';
export const metaServer = 'io.modelcontextprotocol/serverInfo';
