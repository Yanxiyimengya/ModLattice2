import { endpoints, endpointFor, type Vendor } from './wire';

// Application-pinned, provider-published limits, reviewed 2026-12-29.
// Exact IDs/explicit aliases only. Refresh these entries in a release after
// checking the linked provider pages. No credentials or requests to a third
// party are needed. Provider-reported limits take precedence.
type Limit = Readonly<{context:number;output:number;input?:number}>;
const deepseekFlash={context:1_000_000,output:384_000};
const gpt41={context:1_047_576,output:32_768};
const gpt54={context:1_050_000,output:128_000};
const gpt54mini={context:400_000,output:128_000};
const claude56={context:1_000_000,output:128_000};
const rows:Partial<Record<Vendor,Readonly<Record<string,Limit>>>>={
  // https://api-docs.deepseek.com/quick_start/pricing/
  deepseek:{'deepseek-flash':deepseekFlash,'deepseek-v4-flash':deepseekFlash,
    'deepseek-v4-flash-vision-exp':deepseekFlash,'deepseek-v4-pro':deepseekFlash},
  // https://developers.openai.com/api/docs/models/gpt-4.1
  // https://developers.openai.com/api/docs/models/gpt-5.4
  // https://developers.openai.com/api/docs/models/gpt-5.4-mini
  openai:{'gpt-4.1':gpt41,'gpt-4.1-2025-04-14':gpt41,
    'gpt-4.1-mini':gpt41,'gpt-4.1-mini-2025-04-14':gpt41,
    'gpt-5.4':gpt54,'gpt-5.4-2026-03-05':gpt54,
    'gpt-5.4-mini':gpt54mini,'gpt-5.4-mini-2026-03-17':gpt54mini},
  // https://platform.claude.com/docs/en/models/sonnet-5-6/overview
  anthropic:{'claude-sonnet-5-6':claude56}
};
export function catalogCapacity(model:string,vendor?:Vendor,endpoint?:string):Limit|undefined {
  if(!vendor||!endpoint)return;
  const canonical=endpointFor(vendor,endpoint);
  const deepseek=canonical===endpoints.deepseek||canonical==='https://api.deepseek.com/v1/chat/completions';
  // The compatible protocol can reach an official host, but the origin AND
  // exact API path must establish the publisher, never the model's spelling.
  const publisher=vendor==='compatible'?
    (deepseek?'deepseek':canonical==='https://api.openai.com/v1/chat/completions'?'openai':undefined):
    canonical===endpoints[vendor]||vendor==='deepseek'&&deepseek?vendor:undefined;
  if(!publisher)return;
  const group=rows[publisher];
  return group&&Object.hasOwn(group,model)?group[model]:undefined;
}
