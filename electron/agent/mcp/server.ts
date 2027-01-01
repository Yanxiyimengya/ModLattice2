import { Authority, Catalog, Harness } from '../node/runtime';
import { check, data, object, own, type Dict, type Json } from '../core/data';
import type { ToolDomain } from '../core/domain';
import type { Identity, RunEvent, Tool } from '../core/protocol';
import { classic, Lines, metaCapabilities, metaServer, metaVersion, modern } from './channel';

const serverInfo = { name: 'modlattice-readonly', version: '0.1.0' };
const capabilities = { tools: { listChanged: false } };
const cache = { ttlMs: 0, cacheScope: 'private' };
export interface ReadOnlyServer {
  identity: Identity;
  tools: readonly Tool[];
  expose: readonly string[];
  audit?: (event: RunEvent) => void;
}

export interface ReadPolicy {
  readonly allow: readonly string[];
  readonly domain: ToolDomain;
}

// A channel can select a subset of the host allowlist. It cannot replace it.
export function pinReads(options: Pick<ReadOnlyServer, 'tools' | 'expose'>, policy: ReadPolicy) {
  const names = [...options.expose];
  check(policy && names.length > 0 && new Set(names).size === names.length && names.length <= 64, 'denied');
  const selected = options.tools.filter(t=>names.includes(t.name));
  check(selected.every(t=>t.access === 'read' && policy.allow.includes(t.name)), 'denied');
  check(selected.length === names.length && new Set(selected.map((t) => t.name)).size === names.length, 'denied');
  // Pin the implementations and schema snapshot that we describe. A changed
  // catalogue or document selection needs a fresh host-owned connection.
  const registered = new Catalog(selected);
  return selected.map((t) => registered.get(t.name));
}

// Explicitly scope each private channel to an independent actor and selected
// reads. Sender-supplied roots, configuration and approval tokens are ignored.
export function serveReadOnly(channel: Lines, options: ReadOnlyServer, policy: ReadPolicy) {
  const granted = pinReads(options,policy);
  const names = granted.map(t=>t.name);
  const authority = new Authority(options.identity, { read: true, tools: names });
  const audit = options.audit;
  const descriptors = data(
    granted.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input })),
    196_608
  );
  const requests = new Map<string | number, AbortController>();
  let legacy: 'new' | 'initializing' | 'ready' = 'new';
  let closed = false;
  const dispose = () => {
    closed = true;
    for (const controller of requests.values()) controller.abort('cancel');
    requests.clear();
  };
  channel.listen((packet) => {
    check(typeof packet.method === 'string' && !own(packet, 'result') && !own(packet, 'error'), 'protocol');
    const method = packet.method;
    const invalidParams = packet.params !== undefined && !object(packet.params);
    const params = object(packet.params) ? packet.params : {};
    if (!own(packet, 'id')) {
      if (invalidParams) return;
      if (method === 'notifications/initialized' && legacy === 'initializing') legacy = 'ready';
      if (
        method === 'notifications/cancelled' &&
        (typeof params.requestId === 'string' || typeof params.requestId === 'number')
      )
        requests.get(params.requestId)?.abort('cancel');
      return;
    }
    const id = packet.id;
    check(
      ((typeof id === 'string' && id.length <= 128) || (typeof id === 'number' && Number.isSafeInteger(id))) &&
        !requests.has(id),
      'protocol'
    );
    function error(code: number, message: string, detail?: Dict) {
      channel.send({ jsonrpc: '2.0', id: id!, error: { code, message, ...(detail && { data: detail }) } });
    }
    if (requests.size >= 8) return error(-32603, 'Busy');
    const meta = params._meta;
    if (invalidParams || (meta !== undefined && !object(meta))) return error(-32602, 'Invalid parameters');
    const revision = object(meta) ? meta[metaVersion] : undefined;
    const isModern = revision !== undefined;
    function result(body: Dict) {
      const header = isModern ? { resultType: 'complete', _meta: { [metaServer]: serverInfo } } : {};
      channel.send({ jsonrpc: '2.0', id: id!, result: { ...header, ...body } as Dict });
    }
    if (isModern) {
      // The unsupported-version response may only echo a bounded date string.
      if (typeof revision !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(revision))
        return error(-32602, 'Invalid protocol version');
      if (revision !== modern)
        return error(-32022, 'Unsupported protocol version', {
          requested: revision,
          supported: [modern, classic],
        });
      if (!object(meta) || !object(meta[metaCapabilities])) return error(-32602, 'Missing client capabilities');
      if (method === 'server/discover')
        return result({ ...cache, supportedVersions: [modern, classic], capabilities });
    } else {
      if (
        method === 'initialize' &&
        legacy === 'new' &&
        typeof params.protocolVersion === 'string' &&
        object(params.clientInfo) &&
        object(params.capabilities)
      ) {
        legacy = 'initializing';
        return result({ protocolVersion: classic, capabilities, serverInfo });
      }
      if (method === 'ping') return result({});
      if (legacy !== 'ready') return error(-32600, 'Initialization required');
    }
    if (method === 'tools/list') {
      if (params.cursor !== undefined) return error(-32602, 'Unknown cursor');
      return result({ ...(isModern ? cache : {}), tools: descriptors });
    }
    if (method !== 'tools/call') return error(-32601, 'Unknown method');
    const tool = granted.find((t) => t.name === params.name);
    if (!tool || (params.arguments !== undefined && !object(params.arguments)))
      return error(-32602, 'Invalid tool or arguments');
    const controller = new AbortController();
    requests.set(id, controller);
    // No long-term cache of external client tasks or model-derived credentials.
    const harness = new Harness({ tools: granted, authority, domain:policy.domain });
    void harness
      .start(
        { mode: 'direct', goal: 'Read ' + tool.name, tool: tool.name, input: params.arguments ?? {} },
        { signal: controller.signal, onEvent: audit }
      )
      .then((report) => {
        if (controller.signal.aborted || closed) return;
        const out = report.turns[0]?.outcomes[0]?.result;
        const ok = report.status === 'succeeded' && out?.ok;
        const value: Json = ok ? out.value : { error: report.reason ?? 'tool_error' };
        result({
          isError: !ok,
          content: [{ type: 'text', text: JSON.stringify(value) }],
          ...(ok && object(value) ? { structuredContent: value } : {}),
        });
      })
      .catch(() => {
        if (!closed && !controller.signal.aborted) {
          try {
            error(-32603, 'Request failed');
          } catch {
            channel.close();
          }
        }
      })
      .finally(() => {
        requests.delete(id);
      });
  }, dispose);
  return () => channel.close();
}
