import { createHash, randomUUID } from 'node:crypto';
import { ProjectError, type KernelHost } from '../../kernel/types';

export const uuid = () => randomUUID();
export const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
export const nodeHost: KernelHost = Object.freeze({
  uuid, digest,
  encode: (text: string) => Buffer.from(text, 'utf8'),
  decode(bytes: Uint8Array) {
    try { return decoder.decode(bytes); }
    catch (cause) { throw new ProjectError('invalid-utf8', undefined, { cause }); }
  },
});
