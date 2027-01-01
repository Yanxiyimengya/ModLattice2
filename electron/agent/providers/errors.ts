import { Fault, object, type Code, type ProviderDiagnostic } from '../core/data';
import { zh } from '../../i18n/agent';

// Only inspect error envelopes. User input, generated text and refusal prose
// must never be used to guess a moderation decision or be echoed to the UI.
export function providerFailure(value: unknown, withImages: boolean, status?: number,retryAfter?:number) {
  const error = object(value) && (object(value.error)||typeof value.error==='string') ? value.error : value;
  const rawCode=object(error)&&error.code!=null?error.code:object(value)?value.code:undefined;
  const detailCode=typeof rawCode==='string'||typeof rawCode==='number'?String(rawCode):'';
  const issue=(code:Code,signal?:ProviderDiagnostic['signal'],transient=false,feedback?:string)=>
    new Fault(code,transient,feedback,transient?retryAfter:undefined).atProvider({
      ...(status===undefined?{stage:'stream'}:{stage:'http',httpStatus:status}),
      ...(signal?{signal}:{}),
      ...(/^[0-9]{1,8}$/.test(detailCode)?{detailCode}:{})
    });
  const detail = object(error) ? [error.code,error.type,error.param,error.message].filter(x=>typeof x==='string').join(' ')
    : typeof error === 'string' ? error : '';
  const message=typeof error==='string'?error:object(error)&&typeof error.message==='string'?error.message:'';
  const identifiers=object(error)?[error.code,error.type,object(error.innererror)?error.innererror.code:null]:[];
  // Some gateways send a bare error code. A parameter name or an arbitrary
  // occurrence in an explanatory sentence is not a moderation decision.
  if(/^[a-zA-Z_-]{1,80}$/.test(message.trim()))identifiers.push(message.trim());
  const tags=identifiers.filter(x=>typeof x==='string')
    .map(x=>x.replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase()).join(' ');
  if(status===401)return issue('provider_auth');
  if(/\b(?:content[_ -]?(?:filter(?:ed|ing)?|policy[_ -]?violation|moderation|blocked|inspection_failed)|responsible_?ai_?policy_?violation|sensitive[_ -]?content|data_inspection_failed|inappropriate_content|output_blocked|input_blocked|safety_violation)\b/i.test(tags) ||
    /(?:内容|输入|输出|请求|回复|回答).{0,16}(?:审核未通过|审核不通过|触发.{0,6}(?:风控|审核|安全策略)|包含敏感|涉及敏感|违反.{0,8}(?:政策|规定|规范)|被拦截)|内容安全审核失败|检测到敏感(?:词|信息|内容)/.test(detail) ||
    /(?:blocked|flagged|filtered) (?:by|due to) (?:the )?(?:safety|moderation|content)|violates? (?:our |the )?(?:content|safety) polic/i.test(message))
    return issue('content_filtered','content_filter');
  if(/\b(?:refusal|model_refused|request_refused)\b/i.test(tags))return issue('model_refused','refusal');
  if(status===403||/authentication_error|invalid_api_key/i.test(detail))return issue('provider_auth');
  if(status===402||/insufficient_quota|insufficient[_ ]balance|billing_hard_limit|余额不足|额度已用尽/i.test(tags+' '+detail))
    return issue('provider_quota','quota');
  if(status===429||/rate_limit|too many requests|请求频率过高/i.test(detail))return issue('rate_limited','rate_limit',true);
  if(status===413)return issue('context_full',undefined,false,'provider-request-size');
  if(/context_length_exceeded|context_window_exceeded|input_token_limit_exceeded|maximum context length|context window|too many input tokens|prompt (?:is )?too long|输入\s*token[^。]{0,40}超[过出]|上下文长度超[过限]/i.test(detail))
    return issue('context_full',undefined,false,'provider-context-limit');
  if(status===408||status===504||/\b(?:timeout|request_timeout|gateway_timeout)\b/i.test(tags))
    return issue('timeout','timeout',true);
  if((status!==undefined && status>=500 && status<600) ||
    /\b(?:server_error|internal_error|internal_server_error|overloaded_error|api_error|service_unavailable|temporarily_unavailable|upstream_error|bad_gateway)\b/i.test(tags) ||
    /internal server error|service (?:temporarily )?unavailable|server (?:is )?overloaded|服务(?:器)?(?:暂时不可用|繁忙|过载)/i.test(detail))
    return issue('provider_unavailable','server_error',true);
  if (/reasoning[_. ]?effort|output_config|enable_thinking|thinking[_. ]type|budget_tokens|\beffort\b/i.test(detail)) return issue('effort_rejected');
  if (withImages) {
    if(/too many images|image(?:s| count).{0,30}(?:limit|maximum)|maximum.{0,30}(?:number of )?images|total.{0,20}image.{0,20}(?:limit|exceed)/i.test(detail))
      return issue('image_rejected',undefined,false,'visual-capacity');
    if (/image|multi.?modal|vision/i.test(detail) ||
        zh['agent.tags.images'].split(' ').some(word=>detail.includes(word))) return issue('image_rejected');
    if ([400,413,415,422].includes(status ?? 0) || /invalid_request|unsupported_content/i.test(detail))
      return issue('image_request_failed');
  }
  if(status!==undefined && status>=400 && status<500 || /invalid_request|invalid_parameter|model_not_found/i.test(tags))
    return issue('provider_request','invalid_request');
  return issue('provider_error',status===undefined?'error':'unexpected_response');
}

const networkCodes=new Set(['ETIMEDOUT','ENOTFOUND','EAI_AGAIN','ECONNREFUSED','ECONNRESET',
  'ENETUNREACH','EHOSTUNREACH','EPIPE','ERR_STREAM_PREMATURE_CLOSE','ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_HAS_EXPIRED','DEPTH_ZERO_SELF_SIGNED_CERT','UNABLE_TO_VERIFY_LEAF_SIGNATURE']);
export function transportFailure(error:unknown,started:boolean) {
  const code=error instanceof Error && 'code' in error ? error.code : undefined;
  const detail=typeof code==='string'&&networkCodes.has(code)?{detailCode:code}:{};
  if(code==='ETIMEDOUT')return new Fault('timeout',true).atProvider({
    stage:started?'stream':'connect',signal:'timeout',...detail});
  if(started)return new Fault('incomplete',true).atProvider({stage:'stream',signal:'connection_lost',...detail});
  const permanent=!!detail.detailCode&&/CERT|SIGNATURE/.test(detail.detailCode);
  return new Fault('provider_network',!permanent).atProvider({stage:'connect',...detail});
}

export function stopFailure(reason:unknown) {
  switch(reason){
    case 'content_filter': case 'content_filtered': case 'safety': case 'content_blocked':
      return new Fault('content_filtered').atProvider({stage:'stream',signal:'content_filter'});
    case 'refusal': case 'refused':
      return new Fault('model_refused').atProvider({stage:'stream',signal:'refusal'});
    case 'length': case 'max_tokens': case 'max_output_tokens':
      return new Fault('output_limit').atProvider({stage:'stream',signal:'length'});
    case 'error':
      return new Fault('provider_error').atProvider({stage:'stream',signal:'error'});
  }
}
