import type { ModelEntry } from '../protocol';
import { transportContextCeiling } from '../core/budget';
import { check } from '../core/data';
import { catalogCapacity } from './model-capacity';
import type { Vendor } from './wire';

type Source='manual'|'provider'|'catalog'|'fallback';
type Config=ModelEntry & {vendor?:Vendor;endpoint?:string};

// Trust only positive integral limits, never provider-proposed generation options.
export function capacity(n:unknown, min=1):number|undefined {
  return typeof n==='number' && Number.isSafeInteger(n) && n>=min && n<=60_000_000 ? n : undefined;
}
function choose(manual:unknown,provider:unknown,catalog:unknown,min:number,fallback?:number):{value?:number;source:Source} {
  const a=capacity(manual,min),b=capacity(provider,min),c=capacity(catalog,min);
  return a?{value:a,source:'manual'}:b?{value:b,source:'provider'}:c?{value:c,source:'catalog'}:{value:fallback,source:'fallback'};
}
export function budgetDetails(row:Config) {
  const known={...catalogCapacity(row.model,row.vendor,row.endpoint),...row.catalog};
  const input=choose(row.inputTokens,row.detectedInput,known?.input,2048);
  // An input-only limit is a conservative total-window fallback; do not
  // assume every provider allows input + maximum output simultaneously.
  const context=choose(row.contextTokens,row.detectedContext,known?.context,2048,input.value??transportContextCeiling);
  if(context.source==='fallback'&&input.value)context.source=input.source;
  const output=choose(row.outputTokens,row.detectedOutput,known?.output,1);
  return {contextTokens:context.value!,
    ...(input.value?{inputTokens:Math.min(input.value,context.value!)}:{}),
    ...(output.value?{outputTokens:Math.min(output.value,context.value!-1024)}:{}),
    contextSource:context.source,inputSource:input.source,outputSource:output.source};
}
export function budgets(row:Config) {
  const {contextTokens,inputTokens,outputTokens,contextSource}=budgetDetails(row);
  return {contextTokens,...(inputTokens?{inputTokens}:{}),...(outputTokens?{outputTokens}:{}),
    ...(contextSource==='fallback'?{autoContext:true}:{})};
}
export function checkedBudget(row:Config) {
  const {contextTokens,inputTokens,outputTokens,detectedContext,detectedInput,detectedOutput}=row;
  for(const value of [contextTokens,inputTokens,detectedContext,detectedInput]) check(value===undefined || capacity(value,2048),'bad_args');
  for(const value of [outputTokens,detectedOutput]) check(value===undefined || capacity(value),'bad_args');
  check(outputTokens===undefined || outputTokens<=budgets(row).contextTokens-1024,'bad_args');
  check(inputTokens===undefined || inputTokens<=budgets(row).contextTokens,'bad_args');
  return {contextTokens,inputTokens,outputTokens,detectedContext,detectedInput,detectedOutput};
}
