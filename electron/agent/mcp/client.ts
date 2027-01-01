import {
  alive,
  canonical,
  check,
  data,
  deadline,
  Fault,
  object,
  own,
  safeResult,
  uid,
  validName,
  type Dict,
  type Json,
} from '../node/data';
import type { EffectTool, ToolSpec } from '../core/protocol';
import { bindings } from './bindings';
import { checkMcpReply } from './media';
import type { ServerConfig } from './config';
import { classic, type Channel, metaCapabilities, metaClient, metaVersion, modern, type Revision } from './channel';

export interface Pin extends ToolSpec {
  remote: string;
}
interface InFlight {
  serviceCall:boolean;
  accept(d: Dict): void;
  reject(e: Fault): void;
}
const clientInfo = { name: 'modlattice-harness', version: '0.1.0' };

// The host provisioned this particular channel, peer label and exact local pins.
// The server's own descriptions, annotations and instructions convey no authority.
export class McpClient {
  readonly #pending = new Map<string, InFlight>();
  #closed = false;
  #generation = 0;
  #connected = false;
  #capabilities:Dict={};
  #notifications = 0;
  constructor(
    private readonly channel: Channel,
    readonly label: string,
    readonly revision: Revision = modern,
    private readonly hooks?:{closed:(e:Fault)=>void;changed:()=>void}
  ) {
    check(validName(label) && (revision === modern || revision === classic), 'bad_args');
    channel.listen(
      (message) => {
        if (typeof message.method === 'string') {
          if(this.hooks&&own(message,'id')){
            check(typeof message.id==='string'||typeof message.id==='number','protocol');
            void this.channel.send({jsonrpc:'2.0',id:message.id,...(message.method==='ping'
              ?{result:{}}:{error:{code:-32601,message:'Unsupported method'}})});
            return;
          }
          check(!own(message, 'id') && ++this.#notifications <= (this.hooks?4096:128), 'unsupported');
          if(message.method==='notifications/tools/list_changed'){
            this.#generation++;
            this.hooks?.changed();
          }
          return;
        }
        check(typeof message.id === 'string', 'protocol');
        const pending = this.#pending.get(message.id);
        if (!pending) return; // a late response to a cancelled request
        check(own(message, 'error') !== own(message, 'result'), 'protocol');
        if (object(message.error)){
          if(pending.serviceCall)pending.accept({isError:true,content:[{type:'text',text:
            typeof message.error.message==='string'?message.error.message:'MCP request rejected'}]});
          else pending.reject(new Fault('tool_error'));
        }
        else {
          check(object(message.result), 'protocol');
          if (this.revision === modern) check(message.result.resultType === 'complete', 'unsupported');
          pending.accept(message.result);
        }
      },
      (reason) => {
        this.#closed = true;
        this.#generation++;
        for (const p of this.#pending.values()) p.reject(reason);
        this.hooks?.closed(reason);
      }
    );
  }
  close() {
    this.channel.close();
  }
  #request(method: string, params: Dict, signal: AbortSignal) {
    alive(signal);
    check(!this.#closed && this.#pending.size < 8, 'not_ready');
    const id = uid();
    if (this.revision === modern)
      params._meta = { [metaVersion]: modern, [metaCapabilities]: {}, [metaClient]: clientInfo };
    return new Promise<Dict>((resolve, reject) => {
      const clear = () => {
        this.#pending.delete(id);
        signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        clear();
        try {
          this.channel.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id } });
        } catch {
          /* Connection already gone. */
        }
        reject(new Fault('interrupted'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.#pending.set(id, {
        serviceCall:method==='tools/call'||!!this.hooks&&!['initialize','server/discover','tools/list'].includes(method),
        accept: (d) => {
          clear();
          resolve(d);
        },
        reject: (e) => {
          clear();
          reject(e);
        },
      });
      try {
        this.channel.send({ jsonrpc: '2.0', method, id, params });
      } catch (e) {
        clear();
        reject(e);
      }
    });
  }
  async #connect(signal: AbortSignal) {
    const modernMode = this.revision === modern;
    const hello = modernMode
      ? await this.#request('server/discover', {}, signal)
      : await this.#request('initialize', { protocolVersion: classic, capabilities: {}, clientInfo }, signal);
    check(object(hello.capabilities) && (object(hello.capabilities.tools)||
      this.hooks&&(object(hello.capabilities.resources)||object(hello.capabilities.prompts))), 'unsupported');
    check(!this.hooks||!object(hello.serverInfo)||hello.serverInfo.name!=='modlattice-live','denied');
    this.#capabilities=hello.capabilities;
    if (modernMode)
      check(Array.isArray(hello.supportedVersions) && hello.supportedVersions.includes(modern), 'unsupported');
    else {
      const version=hello.protocolVersion;
      check(typeof version==='string'&&(version===classic||this.hooks&&['2025-06-18','2025-03-26','2024-11-05'].includes(version)),'unsupported');
      this.channel.negotiated?.(version);
      await this.channel.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    }
    this.#connected = true;
  }
  private async discover(local:AbortSignal){
      if (!this.#connected) await this.#connect(local);
      const generation = ++this.#generation;
      const schemas = new Map<string, Dict>(),
        seen = new Set<string>();
      let cursor: string | undefined;
      if(object(this.#capabilities.tools))do {
        const page = await this.#request('tools/list', cursor ? { cursor } : {}, local);
        check(Array.isArray(page.tools) && page.tools.length <= 512, 'protocol');
        for (const entry of page.tools) {
          check(
            object(entry) &&
              typeof entry.name === 'string' &&
              entry.name.length <= 128 &&
              object(entry.inputSchema) &&
              !schemas.has(entry.name) &&
              schemas.size < 1024,
            'protocol'
          );
          schemas.set(entry.name, entry);
        }
        if (page.nextCursor === undefined) break;
        check(
          typeof page.nextCursor === 'string' &&
            page.nextCursor.length > 0 &&
            page.nextCursor.length <= 512 &&
            !seen.has(page.nextCursor) &&
            seen.size < 15,
          'protocol'
        );
        cursor = page.nextCursor;
        seen.add(cursor);
      } while (cursor);
      check(this.#generation === generation && !this.#closed, 'scope_changed');
      return {schemas,generation};
  }
  async services(cfg:ServerConfig,signal:AbortSignal){
    check(this.hooks,'denied');
    const {schemas,generation}=await this.discover(signal);
    const current=()=>check(this.#generation===generation&&!this.#closed,'scope_changed');
    return bindings(cfg,uid(),[...schemas.values()],this.#capabilities,current,
      (method,args,local)=>this.#request(method,args,local));
  }
  async bind(pins: readonly Pin[], signal = new AbortController().signal): Promise<EffectTool[]> {
    check(pins.length > 0 && pins.length <= 64, 'limit');
    return deadline(signal, 8000, async (local) => {
      const {schemas,generation}=await this.discover(local);
      return pins.map((p) => {
        const pin = structuredClone(p);
        check(validName(pin.name) && /^[\w.-]{1,128}$/.test(pin.remote), 'bad_args');
        const entry=schemas.get(pin.remote);
        const schema = entry?.inputSchema;
        check(schema && canonical(schema) === canonical(data(pin.input)), 'unsupported');
        const current = () => check(!this.#closed && this.#generation === generation, 'scope_changed');
        const target = this.label + '/' + pin.remote;
        const tool: EffectTool = {
          name: pin.name,
          version: this.revision + '/' + target + '/' + generation,
          input: pin.input,
          description: pin.description,
          access: 'mcp',
          mcpReadOnly:object(entry?.annotations)&&entry.annotations.readOnlyHint===true?true:null,
          preview(input) {
            current();
            return {
              target,
              details: {
                method: 'tools/call',
                name: pin.remote,
                arguments: input,
                warning: 'External peer. Arguments will be shared. Effects may be irreversible.',
              },
            };
          },
          run: async (input, ctx) => {
            current();
            ctx.assertCurrent();
            const review=ctx.reviewed;
            check(review?.target===target && object(review.details) && review.details.method==='tools/call' &&
              review.details.name===pin.remote && canonical(review.details.arguments)===canonical(input) &&
              ctx.expiresAt && Date.now()<ctx.expiresAt,'denied');
            const response = await this.#request('tools/call', { name: pin.remote, arguments: input }, ctx.signal);
            current();
            ctx.assertCurrent();
            return extract(response);
          },
        };
        return tool;
      });
    });
  }
}

function extract(result: Dict): Json {
  // No automatic URI loading, rendering, instructions or secondary requests.
  checkMcpReply(result);
  check(result.isError === undefined || result.isError === false, 'protocol');
  check(Array.isArray(result.content) && result.content.length <= 32, 'protocol');
  const text = result.content.map((block) => {
    check(object(block) && block.type === 'text' && typeof block.text === 'string', 'unsupported');
    return block.text;
  });
  if (result.structuredContent !== undefined) {
    check(object(result.structuredContent), 'protocol');
    return safeResult(result.structuredContent);
  }
  return safeResult({ text });
}
