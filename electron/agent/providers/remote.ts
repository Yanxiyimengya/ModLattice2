import {allowedWireBytes} from '../core/budget';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { alive, bytes, check, Fault, noSecrets, own } from '../core/data';
import type { Model, ModelContext, ModelRequest } from '../core/protocol';
import { sse, type StreamBody } from './sse';
import { decode } from './streams';
import { providerFailure, transportFailure } from './errors';
import { encode, endpoints, modelId, type Vendor } from './wire';
import { switchOverride, type Effort, type Continuation, type ThinkingControl } from './effort';
import {disableVisuals,selectFrames,type VisualContext,type VisualFrame} from './image';

export interface WireRequest {
  endpoint: string;
  headers: Record<string, string>;
  body: string;
  withImages?: boolean;
  signal: AbortSignal;
}
export type Transport = (request: WireRequest) => Promise<StreamBody>;

export function authHeaders(vendor: Vendor, secret: string): Record<string, string> {
  if (vendor === 'anthropic') return { 'x-api-key': secret, 'anthropic-version': '2023-06-01' };
  return secret ? { authorization: 'Bearer ' + secret } : {};
}

// Absolute API paths only. No redirection, userinfo, query secrets, implicit
// localhost resolution, ambient proxy credentials or inherited cookies.
export function apiURL(raw: string) {
  check(
    typeof raw === 'string' &&
      raw.length <= 240 &&
      /^(?:https:\/\/[a-z0-9.-]+(?::\d{1,5})?|http:\/\/127\.0\.0\.1:\d{1,5})\/[\w./-]+$/.test(raw),
    'bad_args'
  );
  noSecrets(raw);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Fault('bad_args');
  }
  check(url.href === raw && url.port !== '0' && !raw.endsWith('/'), 'bad_args');
  return raw;
}

export const httpsTransport: Transport = async ({ endpoint, headers, body, signal, withImages = false }) => {
  try {
    apiURL(endpoint);
  } catch {
    throw new Fault('denied');
  }
  alive(signal);
  return new Promise((resolve, reject) => {
    const send = endpoint.startsWith('https:') ? httpsRequest : httpRequest;
    const req = send(
      endpoint,
      {
        method: 'POST',
        signal,
        headers,
        agent: false,
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
        maxHeaderSize: 32_768,
      },
      async (res) => {
        if (res.statusCode !== 200 || !/^(?:text\/event-stream|application\/(?:[\w.+-]+\+)?json)(?:[ ;]|$)/i.test(res.headers['content-type'] ?? '')) {
          let error: unknown;
          try {
            if (res.statusCode === 200 || (res.statusCode ?? 0) >= 400) {
              const chunks: Buffer[] = [];
              let size = 0;
              for await (const chunk of res) {
                if ((size += chunk.length) > 16384) break;
                chunks.push(chunk);
              }
              const text = Buffer.concat(chunks).toString('utf8');
              try { error = JSON.parse(text); } catch { error = text; }
            }
          } catch { /* rely on status only */ }
          finally { res.destroy(); }
          const retry=res.headers['retry-after'];
          const ms=retry && (/^\d+$/.test(retry)?Number(retry)*1000:Date.parse(retry)-Date.now());
          reject(providerFailure(error,withImages,res.statusCode,typeof ms==='number'&&ms>0?ms:undefined));
          return;
        }
        resolve(res);
      }
    );
    req.once('error', error => reject(transportFailure(error,false)));
    req.end(body);
  });
};

export interface RemoteOptions {
  vendor: Vendor;
  model: string;
  // Invoked only after validating the configured destination and payload.
  credential: (vendor: Vendor) => Promise<string>;
  transport?: Transport;
  endpoint?: string;
  images?: readonly string[] | (() => readonly string[]);
  visual?:VisualContext;
  vision?:boolean;
  catalog?:import('../../model-capabilities/controls').Match;
  efforts?:Effort[];
  toolsOverride?:boolean;
  detectedTools?:boolean;
  effort?: Effort;
  thinking?: ThinkingControl;
  effortOverride?: readonly Effort[];
  replay?: Continuation[];
}
export function remoteModel(options: RemoteOptions): Model {
  const { vendor, model, credential, transport = httpsTransport } = options;
  check((vendor === 'compatible' || own(endpoints, vendor)) && modelId.test(model), 'bad_args');
  noSecrets(model);
  const endpoint = apiURL(options.endpoint ?? (vendor === 'compatible' ? '' : endpoints[vendor]));
  const source = options.images;
  const replay = options.replay ?? [];
  const images = typeof source === 'function' ? source : () => source ?? [];
  let frames:VisualFrame[]=[];
  return Object.freeze({
    id: vendor + '/' + model,
    kind: 'remote' as const,
    supportsNonStreaming:true,
    get imageTokens() { return (options.visual?frames.length:images().length)*1024; },
    ...(options.visual?{
      prepareImages(limits:import('../core/protocol').Limits){
        // A paused task can resume after automatic previews were turned off.
        // Apply the preference again before budgeting, preserving manual attachments.
        const visual=options.visual!;
        frames=selectFrames(options.vision===false?
          {...visual,frames:visual.frames.filter(f=>!f.operation)}:visual,limits);
        return frames.length*1024;
      },
      reduceImages(){
        if(frames.length<=1)return false;
        options.visual!.visibleCap=Math.max(1,Math.floor(frames.length/2));
        options.visual!.revision++;
        return true;
      },
      disableImages(){return disableVisuals(options.visual!);}
    }:{}),
    async *stream(request: ModelRequest, ctx: ModelContext) {
      // Match the same whole tool turns retained by the context packer.
      const included = new Set(request.history.at(-1)?.turns.map(t => t.outcomes[0]?.call.id));
      for (let i = replay.length - 1; i >= 0; i--) if (!included.has(replay[i]!.call)) replay.splice(i, 1);
      const { effort } = options;
      const thinking = switchOverride(vendor, options.effortOverride) ? 'enable_thinking' :
        options.thinking??(options.efforts===undefined?options.catalog?.thinking:undefined);
      if (typeof thinking === 'object' && effort && effort !== 'none')
        check(request.maxOutput > thinking.min, 'effort_rejected');
      let selected=[...frames];
      const payload=(options.toolsOverride??options.detectedTools??options.catalog?.tools)===false?{...request,tools:[]}:request;
      const packet=()=>encode(vendor,model,payload,options.visual?selected.map(f=>f.image):images(),
        effort,replay,thinking,options.visual&&(options.visual.next||options.visual.disabled)?
          {labels:selected.map(f=>f.id),operations:selected.map(f=>f.operation),disabled:!!options.visual.disabled}:undefined,
          !ctx.nonStreaming);
      let body=packet(),size=bytes(body);
      // Actual base64/JSON wire size is the final authority. Evict only
      // ephemeral pixels, never the attachment source or textual history.
      while(options.visual&&selected.length&&size>allowedWireBytes(request.wireBytes)){
        const oldest=options.visual.frames.find(f=>selected.some(s=>s.id===f.id));
        selected=selected.filter(f=>f.id!==oldest?.id);
        body=packet();size=bytes(body);
      }
      const withImages=options.visual?selected.length>0:images().length>0;
      if(size>allowedWireBytes(request.wireBytes))throw new Fault('context_full',false,'model-request-bytes:'+size);
      noSecrets(body);
      await ctx.authorizeSend(endpoint, body);
      ctx.assertCurrent();
      let started = false;
      try {
        const secret = await credential(vendor);
        ctx.assertCurrent();
        check(
          typeof secret === 'string' &&
            (/^[\x21-\x7e]{1,4096}$/.test(secret) || (!secret && vendor === 'compatible')),
          'denied'
        );
        check(!secret || !body.includes(secret), 'sensitive');
        const headers: Record<string, string> = {
          ...authHeaders(vendor, secret),
          'content-type': 'application/json',
          accept: ctx.nonStreaming?'application/json':'text/event-stream',
          'content-length': String(bytes(body)),
        };
        ctx.assertCurrent();
        const stream = await transport({ endpoint, body, signal: ctx.signal, headers, withImages });
        started = true;
        // A peer may echo an authorization value across SSE fragments. Hold
        // any suffix matching its prefix before releasing the next chunk.
        let tail = '';
        let thinkingTail = '';
        const state: Continuation = { call: '' };
        for await (const event of decode(vendor, sse(stream, ctx.signal, ctx.onFrame), withImages, state,
          new Set(payload.tools.map(t=>t.name)),ctx.singleTool)) {
          // Consume only after the provider completes the request. Retain the
          // original inputs, plus the pending frames on retries and recovery.
          if(event.type==='end'&&options.visual&&selected.some(f=>f.operation)){
            const sent=new Set(selected.filter(f=>f.operation).map(f=>f.id));
            options.visual.frames=options.visual.frames.filter(f=>!sent.has(f.id));
            options.visual.revision++;
          }
          if (event.type === 'call' && !state.call) state.call = event.call.id;
          if (event.type === 'end' && state.call && (state.chat !== undefined || state.encrypted || state.blocks)) {
            const raw = JSON.stringify(state);
            check(!secret || !raw.includes(secret), 'sensitive');
            noSecrets(raw);
            replay.push(state);
          }
          if (!secret) {
            yield event;
            continue;
          }
          if (event.type === 'text') {
            tail += event.text;
            check(!tail.includes(secret), 'sensitive');
            let n = Math.min(tail.length, secret.length - 1);
            while (n && !tail.endsWith(secret.slice(0, n))) n--;
            if (tail.length > n) yield { type: 'text' as const, text: tail.slice(0, tail.length - n) };
            tail = tail.slice(tail.length - n);
          } else if (event.type === 'thinking') {
            thinkingTail += event.text;
            check(!thinkingTail.includes(secret), 'sensitive');
            let n = Math.min(thinkingTail.length, secret.length - 1);
            while (n && !thinkingTail.endsWith(secret.slice(0, n))) n--;
            if (thinkingTail.length > n) yield { type: 'thinking' as const, text: thinkingTail.slice(0, thinkingTail.length - n) };
            thinkingTail = thinkingTail.slice(thinkingTail.length - n);
          } else {
            if (event.type === 'call') check(!JSON.stringify(event.call).includes(secret), 'sensitive');
            if (event.type === 'end' && thinkingTail) {
              yield { type: 'thinking' as const, text: thinkingTail };
              thinkingTail = '';
            }
            if (event.type === 'end' && tail) yield { type: 'text' as const, text: tail };
            yield event;
          }
        }
      } catch (e) {
        alive(ctx.signal);
        if (e instanceof Fault) {
          if(started && !e.provider && ['incomplete','invalid_json','protocol','unsupported'].includes(e.code))
            e.atProvider({stage:'decode'});
          throw e;
        }
        throw transportFailure(e,started);
      }
    },
  });
}
