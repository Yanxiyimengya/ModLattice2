import { object, own, type Dict } from '../agent/core/data';
import { classic, modern, metaCapabilities, metaVersion, metaServer } from '../agent/mcp/channel';
import type { ProjectConnection } from '../application/capabilities';
import { requestId, receive, send } from './channel';
import { connect, options } from './options';
import { operations, problem } from './tools';

const serverInfo = { name:'modlattice-project', version:'1.0.0' };
const capabilities = { tools: { listChanged:false } };
const cache = { ttlMs:0, cacheScope:'private' };

async function serve(connection: ProjectConnection) {
  const tools = operations(connection,true);
  const pending = new Map<string | number, AbortController>();
  let phase: 'new' | 'initialize' | 'ready' = 'new';
  const invalid = (code = -32600) => send({jsonrpc:'2.0',id:null,error:{code,message:'Invalid request'}});
  await receive(async packet => {
    const { id, method, params = {} } = packet;
    if (packet.jsonrpc !== '2.0' || typeof method !== 'string' || own(packet,'result') || own(packet,'error'))
      return invalid();
    if (!own(packet,'id')) {
      if (!object(params)) return;
      if (method === 'notifications/initialized' && phase === 'initialize') phase = 'ready';
      if (method === 'notifications/cancelled' && requestId(params.requestId))
        pending.get(params.requestId)?.abort('cancel');
      return;
    }
    if (!requestId(id) || pending.has(id)) return invalid();
    const error = (code:number, message:string, data?:Dict) => send({jsonrpc:'2.0',id,error:{code,message,data}});
    if (!object(params) || params._meta !== undefined && !object(params._meta))
      return error(-32602,'Invalid parameters');
    const meta = params._meta;
    const version = meta?.[metaVersion];
    const result = (body:object) => send({jsonrpc:'2.0',id,result:{
      ...(version === undefined ? {} : {resultType:'complete', _meta:{[metaServer]:serverInfo}}),...body,
    }});
    if (version !== undefined) {
      if (typeof version !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(version))
        return error(-32602,'Invalid version');
      if (version !== modern) return error(-32022,'Unsupported version',{requested:version,supported:[modern,classic]});
      if (!object(meta?.[metaCapabilities])) return error(-32602,'Missing client capabilities');
      if (method === 'server/discover') return result({...cache,supportedVersions:[modern,classic],capabilities});
    } else {
      if (method === 'initialize' && phase === 'new' && object(params.capabilities) &&
          object(params.clientInfo) && typeof params.protocolVersion === 'string') {
        phase = 'initialize';
        return result({protocolVersion:classic,capabilities,serverInfo});
      }
      if (method === 'ping') return result({});
      if (phase !== 'ready') return error(-32600,'Initialization required');
    }
    if (method === 'tools/list') {
      if (params.cursor !== undefined) return error(-32602,'Unknown cursor');
      return result({...(version === undefined ? {} : cache),tools:tools.list()});
    }
    if (method !== 'tools/call') return error(-32601,'Unknown method');
    const { name, arguments: input = {} } = params;
    if (typeof name !== 'string' || !tools.has(name) || !object(input) ||
        Object.keys(params).some(key => !['name','arguments','_meta'].includes(key)))
      return error(-32602,'Invalid tool or arguments');
    const controller = new AbortController();
    pending.set(id,controller);
    try {
      const value = await tools.call(name,input,controller.signal);
      if (!controller.signal.aborted) await result({
        isError:false,content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value,
      });
    } catch (cause) {
      if (!controller.signal.aborted) {
        const code = problem(cause);
        if (code === 'bad_args') return error(-32602,'Invalid tool arguments');
        return result({isError:true,content:[{type:'text',text:JSON.stringify({error:code})}]});
      }
    } finally { pending.delete(id); }
  }, () => invalid(-32700));
}

export async function mcp(argv:string[]) {
  if(!argv.length||argv.includes('--global')||argv.includes('--headless'))return (await import('./global-mcp')).gateway(argv);
  const connection = await connect(options(argv),true);
  try { await serve(connection); }
  finally { await connection.close(); }
}

if (require.main === module) void mcp(process.argv.slice(2)).catch(error => {
  process.exitCode = 1;
  process.stderr.write(JSON.stringify({error:problem(error)}) + '\n');
});
