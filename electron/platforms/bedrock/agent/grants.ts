import { bedrockDomain } from './domain';
import { digest } from '../../../agent/node/data';
import { packageCommand } from './content';
import { resourceKind } from './editor/port';
import type { EditorPolicy } from './editor/policy';
import { overrideDecision, stockItems, stockPath } from '../items/overrides';
import { Authority, nativeMutation, type BedrockGrants } from './policy';

export const bedrockAgentPolicy: EditorPolicy = {
  domain: bedrockDomain,
  packageCommand,
  nativeMutation,
  projectItems:catalog=>catalog.roots.bp!==undefined,
  authorize({project,catalog,permission,workspace,goal,active,undo,files,projectItem,externalAssets}){
    const writable=permission!=='readOnly';
    const write = undo===undefined && writable && resourceKind(active) === 'item';
    const native = workspace || goal.trim().startsWith('/item-');
    const authoring=workspace || /^\/(?:script-|molang-|content-|subpack-|translation-|worldgen-|block-|document-|texture-|resource-(?:delete|move)|project-validate|web-(?:fetch|search)|run-command)/.test(goal.trim());
    const editorPacks=('world' in catalog.roots && catalog.roots.world ? [] : (['BP','RP'] as const)
      .filter(side=>catalog.roots[side==='BP'?'bp':'rp']!==undefined));
    const createItem = native && writable && catalog.roots.bp !== undefined;
    const importTexture = workspace && writable && catalog.roots.rp !== undefined &&
      (!!files?.some(f=>'imageIndex' in f || 'nativeData' in f && f.kind==='tga') || externalAssets===true);
    const importPackages=writable?(files??[]).flatMap((f,i)=>
      'nativeData' in f && f.kind==='package'?[{id:i+1,hash:digest(Buffer.from(f.nativeData,'base64'))}]:[]):[];
    const domain:BedrockGrants={
      permission,
      editorPacks:authoring && writable ? editorPacks : undefined,
      worldExport:authoring && writable && !!catalog.roots.world,
      roots:writable && (native || authoring || write) ? {bp:catalog.roots.bp,rp:catalog.roots.rp} : undefined,
      draft: write || !!projectItem,
      projectItem,
      draftTargets: write ? [active] : [],
      saveTarget: native && write ? active : undefined,
      createItem,
      stockItems:createItem || undo!==undefined ? stockItems(project.project).filter(s=>overrideDecision(project.project,s.name).allowed)
        .map(s=>'BP/'+stockPath(s)) : undefined,
      importTexture,
      importPackages,
      undoCreation:undo,
    };
    return {
      native,authoring,write,createItem,importTexture,importPackages:structuredClone(importPackages),
      authority:(identity,host,reviewer,generation)=>new Authority(identity,{
        ...host,...domain,localTools:authoring && writable && (!!editorPacks.length || permission==='full'),
      },reviewer,generation),
    };
  },
};
