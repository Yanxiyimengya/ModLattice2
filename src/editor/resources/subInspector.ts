import type {InjectionKey,Ref} from 'vue';
import type {IconName} from 'lattice-ui';
import {plugin,type Asset,type Catalog,type ImportOptions} from '../../../electron/platforms/bedrock/bedrock';
import {isNative,type NativeKind} from '../../../electron/platforms/bedrock/native/registry';
import type {Project} from '../../start/projects';
import type {useDocuments} from '../documents';
import type {ModelRef} from '../iconSources';
import type {UIEditor} from '../native/uiEditor';
import type {Choice,Origin} from './selection';

export interface SubInspectorHost {
  session:string;
  project:Project;
  docs:ReturnType<typeof useDocuments>;
  catalog:Ref<Catalog>;
  ui:UIEditor;
  open:(path:string)=>void;
  source:(path:string)=>void;
  locate:(path:string)=>void;
  reimport:(path:string,hash:string,options:ImportOptions)=>Promise<boolean>;
  create:(kind:NativeKind,target:string)=>void;
}

export type SubTarget =
  | { mode:'native'; path:string }
  | { mode:'asset'; path:string; kind:Asset }
  | { mode:'entry'; path:string }
  | {
      mode:'choice';
      id:string;
      name:string;
      kind:string;
      type:string;
      origin?:Origin;
      packName?:string;
      path?:string;
      preview?:string | ModelRef;
      thumbnail?:string;
      icon?:IconName;
      baked?:boolean;
      tags?:readonly string[];
      aliases?:readonly string[];
    };

export const subInspectorKey:InjectionKey<SubInspectorHost>=Symbol('ml-sub-inspector');
export const subDepthKey:InjectionKey<number>=Symbol('ml-sub-depth');
export const subAncestorsKey:InjectionKey<Ref<ReadonlySet<string>>>=Symbol('ml-sub-ancestors');

const previewableAssets=new Set<string>(['texture','model','audio','animation','behaviorAnimation','controller','behaviorController']);

function assetKindOf(kind:string):Asset|undefined {
  const provider=plugin(kind as Parameters<typeof plugin>[0]).import;
  if(provider&&previewableAssets.has(provider))return provider as Asset;
  if(previewableAssets.has(kind))return kind as Asset;
}

// Native metadata resources that support full Godot-style inline editing.
export function canSubInspect(catalog:Catalog,path?:string):boolean {
  if(!path)return false;
  const row=catalog.objects.find(o=>o.path===path);
  if(!row||row.issue)return false;
  const kind=row.subpack?.kind??row.kind;
  return isNative(kind)&&kind!=='structure'&&kind!=='function'&&kind!=='uiScreen'&&kind!=='dialogue';
}

// Resolve any assigned ResourceField value into its corresponding inline sub-inspector mode.
export function resolveSubTarget(
  catalog:Catalog,
  row:Choice|null|undefined,
  modelValue:string|null|undefined,
  fallbackLabel:string,
  fallbackDisplayName?:string,
):SubTarget|undefined {
  if(!modelValue||modelValue==='unresolved')return undefined;
  const candidatePath=row?.path||(catalog.objects.some(o=>o.path===modelValue)?modelValue:undefined);
  if(candidatePath){
    const entry=catalog.objects.find(o=>o.path===candidatePath);
    if(entry){
      if(!entry.issue){
        const kind=entry.subpack?.kind??entry.kind;
        if(isNative(kind)&&kind!=='structure'&&kind!=='function'&&kind!=='uiScreen'&&kind!=='dialogue')
          return {mode:'native',path:entry.path};
        const asset=assetKindOf(entry.kind);
        if(asset)return {mode:'asset',path:entry.path,kind:asset};
      }
      return {mode:'entry',path:entry.path};
    }
  }
  if(row){
    return {
      mode:'choice',
      id:row.id,
      name:row.name||row.id,
      kind:row.kind,
      type:row.type||fallbackLabel,
      origin:row.origin,
      packName:row.packName,
      path:row.path,
      preview:row.preview,
      thumbnail:row.thumbnail,
      icon:row.icon,
      baked:row.baked,
      tags:row.tags,
      aliases:row.aliases,
    };
  }
  return {
    mode:'choice',
    id:modelValue,
    name:fallbackDisplayName||modelValue,
    kind:'',
    type:fallbackLabel,
  };
}

// Godot-inspired hue-rotated sub-inspector accent palette (cycles cleanly across arbitrary depths).
const palette=['#4a89e8','#8c63e8','#2ea88d','#d9923b'] as const;
export function subLevelColor(depth:number){
  return palette[Math.max(0,depth-1)%palette.length];
}
