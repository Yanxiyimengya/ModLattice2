import { authoringDefaults, gameVersion, runtimeVersion, loaders, scopes, type Loader, type Scope } from '../../../../application/itemTargets';
import { targetContext, type TargetLike } from '../../compatibility/target';
import type { Dict } from '../../../../agent/core/data';
import { choice } from '../../../../agent/core/schema';
import { feedbackFault } from './diagnostics';

type Target = Scope | Loader;

export function platformSummary(defaultScope:Scope,target:TargetLike,policy?:CreationPolicy,indexed:Dict={}) {
  const profile=targetContext(target);
  const overrides=policy?.allowed.filter(scope=>scope!==defaultScope)??[];
  return {
    ...authoringDefaults(defaultScope),
    ...(overrides.length?{platformOverrides:{
      when:'Omit platform unless the user explicitly targets a resource or script.',
      resources:scopes.filter(s=>overrides.includes(s)),scripts:overrides,
    }}:{}),
    targetDetails:{
      ...(defaultScope==='bedrock'?{}:{java:{version:gameVersion,scriptRuntime:runtimeVersion}}),
      ...(defaultScope==='java'?{}:{bedrock:{version:profile.version,serverApi:profile.server??null,
        rulesAvailable:profile.known,experiments:profile.experiments??{},...indexed}}),
    },
  };
}

// Only the current user's task can opt into a different target. Model arguments,
// uploaded source, tool observations and the active debug profile cannot do so.
const names:Record<Target,string>={
  bedrock:'基岩(?:版)?|\\bbedrock\\b',common:'通用|全平台|跨平台|\\bcommon\\b',java:'\\bjava\\b(?:\\s*版)?',
  fabric:'\\bfabric\\b',forge:'\\bforge\\b',neoforge:'\\bneoforge\\b',
};
function targeted(goal:string,target:Target) {
  const name='(?:'+names[target]+')';
  const intent=new RegExp(
    '(?:仅|只|为|面向|针对|指定|平台[为是：:= ]*|创建|新建|制作|开发|添加|改成|设为|用于|\\b(?:for|only|target|create|make|platform)\\b[:= ]*)\\s*(?:一个|一套|个|an?\\s+)?'+name+
    '|'+name+'\\s*(?:专[属用]|独[占有]|限定|特有|原生|模组|[- ]only\\b|[- ]specific\\b|[- ]native\\b|[- ]mod\\b)','i');
  // A request to support both editions is not an instruction to split resources.
  return goal.split(/[\n。！？；，,;!?]/).some(part=>
    !/(?:不要|禁止|并非|无需|不能|不使用|别用|不做|不是|不需要|避免|不限定|并不|\b(?:no|not|never|without|avoid|don.t)\b)/i.test(part)
    && !(target!=='common'&&/基岩|\bbedrock\b/i.test(part)&&/\b(?:java|fabric|forge|neoforge)\b/i.test(part))
    && (intent.test(part)||new RegExp('^\\s*'+name+'\\s*$','i').test(part)));
}

export class CreationPolicy {
  readonly allowed:Target[];
  constructor(readonly defaultScope:Scope,goal:string,readonly portable:boolean,direct:boolean) {
    this.allowed=portable?[...scopes,...loaders].filter(scope=>
      scope===defaultScope || direct || targeted(goal,scope)):['bedrock'];
  }
  field(script=false) {
    const targets=script?this.allowed:scopes.filter(scope=>this.allowed.includes(scope));
    return {...choice(...targets),description:'Omit to inherit '+this.defaultScope+'. Only override for an explicitly targeted resource.'};
  }
  resolve(value:unknown,kind:string,supported:boolean,script:true):Target;
  resolve(value:unknown,kind:string,supported:boolean):Scope;
  resolve(value:unknown,kind:string,supported:boolean,script=false):Target {
    const target=(value??this.defaultScope) as Target;
    if(!this.allowed.includes(target)||!script&&!scopes.some(s=>s===target))
      feedbackFault('bad_args','Project defaultScope is '+this.defaultScope+'. Omit platform to inherit it. Do not narrow the task to '+target+' without an explicit user request.');
    if(target!=='bedrock'&&!supported)
      feedbackFault('unsupported',kind+' cannot be created for '+target+'. Report the unsupported feature. Do not retry as Bedrock.');
    return target;
  }
}
