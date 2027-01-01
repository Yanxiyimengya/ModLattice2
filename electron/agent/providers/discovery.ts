import { get as httpGet, type IncomingMessage } from 'node:http';
import { get as httpsGet } from 'node:https';
import { check, clean, Fault, noSecrets, object, parse } from '../core/data';
import type { ModelEntry } from '../protocol';
import { capabilities } from '../../model-capabilities/controls';
import { apiURL, authHeaders } from './remote';
import { directoryURL, modelId, modelLimit, type Vendor } from './wire';

const maxBytes = 2 * 1024 * 1024;

export function readDirectory(raw: string, secret: string, vendor: Vendor = 'compatible'): ModelEntry[] {
  const body = parse(raw, maxBytes);
  check(!object(body) || !body.error, 'provider_error');
  const list = object(body) ? (Array.isArray(body.data) ? body.data : body.models) : body;
  const rows: unknown[] = Array.isArray(list) ? list : object(list)
    ? Object.entries(list).map(([id, value]) => object(value) ? { ...value, id } : { id }) : [];
  const entries = new Map<string, ModelEntry>();
  for (const row of rows) {
    const id = typeof row === 'string' ? row : object(row) ? row.id : undefined;
    if (typeof id !== 'string' || !modelId.test(id) || entries.has(id)) continue;
    const label = object(row) ? row.display_name ?? row.name : undefined;
    const name = typeof label === 'string' && label.length <= 100 ? clean(label).trim() : '';
    // Never forward raw responses, error bodies or echoed authorization values.
    if (secret && (id.includes(secret) || name.includes(secret))) continue;
    try { noSecrets(id); noSecrets(name); } catch { continue; }
    const item: ModelEntry = name && name !== id ? { model: id, name } : { model: id };
    if(object(row)){
      const {context,input,output,tools,...controls}=capabilities(row,vendor);
      Object.assign(item,controls);
      if(tools!==undefined)item.detectedTools=tools;
      if(context)item.detectedContext=context;
      if(input)item.detectedInput=input;
      if(output)item.detectedOutput=output;
    }
    entries.set(id, item);
    if (entries.size === modelLimit) break;
  }
  check(entries.size, 'not_found');
  return [...entries.values()];
}

export async function discoverModels(vendor: Vendor, endpoint: string, secret: string): Promise<ModelEntry[]> {
  const url = apiURL(directoryURL(vendor, apiURL(endpoint)));
  const signal = AbortSignal.timeout(12_000);
  try {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const get = url.startsWith('https:') ? httpsGet : httpGet;
      get(url, {
        headers: { accept: 'application/json', ...authHeaders(vendor, secret) },
        agent: false, signal, maxHeaderSize: 32_768, minVersion: 'TLSv1.2',
      }, resolve).once('error', reject);
    });
    try {
      if (response.statusCode === 429) throw new Fault('rate_limited');
      if ([401, 403].includes(response.statusCode ?? 0)) throw new Fault('denied');
      check(response.statusCode === 200, 'provider_error');
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of response) {
        check((size += chunk.length) <= maxBytes, 'too_large');
        chunks.push(chunk);
      }
      return readDirectory(Buffer.concat(chunks).toString('utf8'), secret, vendor);
    } finally {
      response.destroy();
    }
  } catch (error) {
    if (signal.aborted) throw new Fault('timeout');
    if (error instanceof Fault) throw error;
    throw new Fault('provider_error');
  }
}
