// Independent serialized transport guard; not a model token or tool limit.
// A full million-token window must not be squeezed into a 512 KiB request.
// The fixed 16 MiB ceiling bounds allocations for unusually large/custom
// declarations, while a rejection can still compact the same authenticated run.
const minimum=512*1024,maximum=16*1024*1024;
export function wireBytesFor(contextTokens:number) {
  return Math.min(maximum,Math.max(minimum,Math.ceil(contextTokens*6)));
}
export function allowedWireBytes(value?:number) {
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>=minimum
    ? Math.min(maximum,value):minimum;
}

// Host allocation guards, independent of the provider's token window. A
// 512 KiB native document can take several times its size when JSON escaped.
export const toolInputBytes=4*1024*1024;
export const reviewBytes=8*1024*1024;
export const replyBytes=16*1024*1024;
export const streamFrameBytes=replyBytes;
export const streamBytes=256*1024*1024;
export const streamFrames=1_048_576;
export const transportContextCeiling=Math.floor(maximum/4);

// Prevent a declared extreme window from building an unbounded packet before
// the serializer can reject it. Normal model capacities remain token-limited.
export function inputBudget(contextTokens:number,inputTokens?:number,outputTokens?:number) {
  const reserve=outputTokens??Math.ceil(contextTokens/8);
  return Math.min(inputTokens??Infinity,contextTokens-Math.min(reserve,Math.floor(contextTokens/2)),
    Math.floor(wireBytesFor(contextTokens)/4));
}
