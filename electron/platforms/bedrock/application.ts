import { outputKind, packageOutputs, PackBlocked, type PackageRequest } from './compatibility/report';
import { openPackage } from './archive';
import { failure } from '../../i18n';
import { ProjectError } from '../../kernel';
import { projectTypes, type ProjectType } from './projectTypes';
import type { ProjectPlatform, PublishOptions } from '../../application/platform';
import type { OutputRequest } from '../../application/artifacts';
import { validUUID } from './native/manifest';
import { requireAdapter } from './compatibility/target';
import { createProject, editProject, projectInfo } from './project';
import { canBuild } from './workspace/profiles';
import { bedrockWorkspace, importBedrockDirectory } from './workspace';
import { portableContent } from './workspace/portable';
import { scopeEdits } from './workspace/scopes';

const isTemplate = (kind:string):kind is ProjectType => Object.hasOwn(projectTypes,kind);

function outputRequest(request:OutputRequest):PackageRequest {
  if(typeof request==='string'){
    const known=packageOutputs.find(value=>value===request);
    if(known)return known;
  }else if(request&&typeof request==='object'&&!Array.isArray(request)){
    const {output,packId}=request;
    if((output==='behavior'||output==='resource'||output==='addon')&&typeof packId==='string'&&validUUID(packId)
        &&Object.hasOwn(request,'output')&&Object.hasOwn(request,'packId')&&Object.keys(request).length===2)
      return {output,packId};
  }
  throw failure('native.outputUnavailable');
}

function publish(options:PublishOptions) {
  return {...options,request:outputRequest(options.request)};
}

export const bedrockPlatform = Object.freeze({
  id:'bedrock',
  shared:{read:portableContent,edit:scopeEdits},
  workbench:true,
  outputName:(name,request)=>outputName(name,outputRequest(request)),blockedReport,
  emptyDirectories:Object.freeze(['BP','RP','Sources','lattice']),
  accepts:profile=>profile.platform==='bedrock',
  canBuild,
  attach(store,cache) {
    const view=bedrockWorkspace(store,cache);
    return {
      ...view,
      package:(profile,options)=>view.package(profile,publish(options)),
      packageMounted:(root,profile,options)=>view.packageMounted(root,profile,publish(options)),
    };
  },
  inspect:projectInfo,
  check:requireAdapter,
  importDirectory:importBedrockDirectory,
  template(kind='addon'){
    if(!isTemplate(kind))return;
    return {type:projectTypes[kind],kind:'ice',namespace:'studio',version:'1.26.70'};
  },
  async listArchive(source){return (await openPackage(source)).listing;},
  async selectArchive(source,member) {
    const {listing}=await openPackage(source);
    const choice=member??listing.defaultChoice;
    if(choice===undefined)throw new ProjectError('member-required');
    return {type:projectTypes.native,selection:{hash:listing.hash,choice}};
  },
  createTemplate:createProject,
  async editSettings(root,hash,settings) { await editProject(root,hash,settings); },
} satisfies ProjectPlatform);

export function blockedReport(error:unknown) {
  return error instanceof PackBlocked ? error.report : undefined;
}
export function outputName(name:string,request:PackageRequest) {
  const output=outputKind(request);
  const suffix=output==='behavior'?'.BP':output==='resource'?'.RP':output==='randomTemplate'?'.Random':'';
  const member=typeof request==='object'&&request?.packId?'.'+String(request.packId).slice(0,8):'';
  return name+member+suffix;
}
