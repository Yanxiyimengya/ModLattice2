import {createHash} from 'node:crypto';
// A generated script module has no source UUID to reuse. Give each pack a
// stable, namespaced UUID without changing an existing manifest or module.
export const scriptUUID=(pack:string)=>generatedUUID('script',pack);
export function generatedUUID(kind:string,pack:string) {
  const b = createHash('sha256').update('modlattice/'+kind+'/' + pack).digest();
  b[6] = (b[6] & 15) | 0x80;
  b[8] = (b[8] & 63) | 0x80;
  const hex = b.subarray(0,16).toString('hex');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

