import {artworkPanel} from './editor/artwork';
import { check } from '../../../agent/core/data';
import type { Tool } from '../../../agent/core/protocol';
import type { AgentPorts, ProjectAccess } from './ports';
import type { BedrockId } from './contract';
import type { EditorService } from '../../../agent/editor/service';
import { ProjectPort } from './editor/workspace';
import { ProjectFiles, projectSummary } from './editor/files';
import { libraryTools } from './editor/library';
import { nativeTools } from './editor/native';
import { editorFocus } from './editor/focus';
import { itemTools } from './editor/items';
import { editorTools, selectedEditorTools } from './editor/tools';
import { textureImport } from './editor/textureImport';
import { externalAssets } from './editor/externalAssets';
import {requestMaterialAccess} from '../../../agent/local/assets';
import { undoCreation } from './editor/undoCreation';
import { toolHints } from '../../../agent/feedback';
import { correction } from './feedback';
import { bedrockAgentPolicy } from './grants';
import { externalTool } from './local';
import { bedrockPeer } from './peer';
import { prepare, task } from './tasks';

const delegateTools=new Set(['workspace_status','project_overview','project_files','project_search','project_read','project_diff',
  'document_inspect','index_search','resource_list','resource_references','script_lsp','script_api','script_platform','script_check',
  'molang_check','molang_api','compatibility_check','item_read','model_inspect','diagnostic_summary','inspector']);

// The active service is selected by desktop composition, never by the model.
export function bedrockEditor(projects:ProjectAccess, host:AgentPorts): EditorService<BedrockId> {
  function requireProject(id:string,current:()=>void) {
    current();
    const project = projects.current();
    check(project && project.id === id, 'scope_changed');
    return project;
  }
  return {
    artwork(request,documents,current,follow){
      return artworkPanel({service:projects,session:requireProject(request.session,current),documents,current},request,follow);
    },
    domain: bedrockAgentPolicy.domain,
    peer: bedrockPeer,
    async offer({session, identity, document, current}) {
      const project = requireProject(session,current);
      const catalog = await projects.agentIndex(project.id);
      current();
      const port = new ProjectPort(projects.api, project, identity, catalog,
        path=>document(path), current, await document(), true);
      current();
      return {active:port.active, tools:editorTools(port)};
    },
    hint: toolHints(correction),
    nativeMutation: bedrockAgentPolicy.nativeMutation,
    external: externalTool,
    delegate: name=>delegateTools.has(name),
    investigator: editorFocus(undefined, true),
    task,
    async bind(request) {
      const { identity, selected, receipts, current, document, documents,
        input, resume, direct, permission, renderUI, afterDeletion, locale, assets, assetRequest } = request;
      const project = requireProject(request.session,current);
      const catalog = await projects.agentIndex(project.id);
      current();
      const writable = permission !== 'readOnly';
      const thread = identity.session;
      const workspace = resume ? !!resume.workspace : !direct;
      const reference = workspace ? resume?.reference ?? input?.reference?.path : undefined;
      const linked = !workspace || !!request.liveWorkspace || !!reference && selected?.path === reference;
      const files = new ProjectFiles(projects.api, project, identity, path => document(path), current,
        () => documents(), () => projects.agentIndex(project.id));
      const editor = workspace && input?.reference ? await files.describe(input.reference, catalog, selected) : undefined;
      const visual = editor?.kind === 'texture' && reference
        ? (await files.image(reference, catalog)).image
        : input?.reference?.image;
      current();
      const goal=resume?.goal??input!.goal;
      // Closed, indexed items can be requested under ordinary onDemand too.
      // Actual writes still pass exact per-operation project permission review;
      // only the host workspace (never direct or read-only) gets the resolver.
      const projectItems = workspace && writable && bedrockAgentPolicy.projectItems(catalog);
      const port = new ProjectPort(
        projects.api,
        project,
        identity,
        catalog,
        (path, commit) => {
          current();
          return document(path, commit);
        },
        current,
        linked ? selected : undefined,
        false,
        receipts,
        () => projects.agentIndex(project.id),
        query => files.labels(catalog,query),
        projectItems,goal,direct||!!request.liveWorkspace,
        catalog.locations?()=>projects.vfs(project.id):undefined
      );
      const summary=()=>projectSummary(project,catalog,port.creation);
      const attachments = input ? prepare(input.goal, input.attachments,
        workspace ? { ...editor, project: summary() } : undefined, visual) : undefined;
      const packageTask=bedrockAgentPolicy.packageCommand(goal);
      check(!direct || !attachments?.names.length || packageTask &&
        attachments.files.every(f=>'nativeData' in f && f.kind==='package'), 'unsupported');
      const { active, handle } = port;
      const undoId = direct && writable && /^\/undo-create\s+([0-9a-f-]{36})$/.exec((resume?.goal ?? input!.goal).trim())?.[1];
      const undo = undoId ? undoCreation(undoId,thread,project,receipts,files,port,projects.undoAgentCreation) : undefined;
      const canUseAssets=!!(assets||assetRequest);
      const access=bedrockAgentPolicy.authorize({
        project,catalog,permission,workspace,goal,active,undo:undo?.target,files:resume?.files??attachments?.files,externalAssets:canUseAssets,
        projectItem:projectItems?target=>{
          current();
          return port.entries.get(target)?.kind==='item';
        }:undefined,
      });
      const {write,native,authoring,createItem,importTexture,importPackages}=access;
      return {
        active:workspace && selected && active ? catalog.locations?.get(selected.path)?.owner??active : active,
        handle, reference, workspace, attachments, write, undo: !!undo,
        allowExternal: workspace || goal.startsWith('/external-audit'),
        authority: access.authority,
        grantKey: (folder, plainContext) => [
          native, createItem, ...(folder?[folder]:[]), ...importPackages,
          ...(workspace ? [reference ?? '', linked, plainContext] : []), ...(importTexture ? ['texture_import'] : []),
        ],
        summary,
        priorities:meta=>/粒子|特效|particle|\bvfx\b/i.test(meta.goal)?['particle_preview','particle_compare','particle_tune','document_edit','content_create']:
          /绑定|bind\b/i.test(meta.goal)&&!/动画|animation/i.test(meta.goal)?['artwork_bind','script_platform']:
          /建模|绘画|美术|绘制贴图|制作贴图|模型制作|模型绑定|动画|animation|artwork|modellattice|modeling|paint/i.test(meta.goal)?
          ['artwork_animation_preview','artwork_animate','artwork_workspace','artwork_inspect','artwork_validate','artwork_import','artwork_bind','artwork_sync','find_tools']:(assets||assetRequest?.candidate)?[...(assetRequest?['external_assets_authorize']:[]),'external_assets','texture_import']:
          meta.files?.some(f=>'imageIndex' in f||'nativeData' in f&&f.kind==='tga')?['texture_import']:[],
        focus: meta => workspace ? editorFocus(typeof editor?.kind==='string' ? editor.kind : selected?.inspector?.kind,
            catalog.objects.some(entry=>entry.kind==='script'),!!meta.files?.length,
            !!editor?.use && typeof editor.use==='object' && 'minecraft:food' in editor.use,
            !!meta.files?.some(file=>'nativeData' in file && file.kind==='structure' || 'text' in file && /\.json$/i.test(file.name)),
            !!meta.files?.some(file=>'text' in file && /\.json$/i.test(file.name) && file.text.includes('"minecraft:item"')),
            !!meta.files?.some(f=>'imageIndex' in f||'nativeData' in f&&f.kind==='tga'),!!(assets||assetRequest?.candidate)) : undefined,
        async tools(meta, work) {
          const tools: Tool[] = undo ? [undo.tool] : [
            // A create may add a readable resource during this task. Do not freeze
            // the pre-create inventory into its schema or change it on resume.
            ...(native ? editorTools(port, direct ? 'steps' : request.liveWorkspace?'both':'command',editor?.kind==='item' && typeof editor.format==='string' ? editor.format : undefined) : await selectedEditorTools(port,identity,'steps')),
            ...port.observations(),
            ...files.tools(meta.files ?? [],catalog,meta.images,meta.visual,port.creation),
            ...(authoring || packageTask ? nativeTools({port,files,work,service:projects,session:project,roots:catalog.roots,uploads:meta.files,
              images:meta.images,visual:meta.visual,renderUI,afterDeletion},host,locale,
              permission==='full' && identity.actor==='editor' && !request.liveWorkspace ? request.localRoot : undefined) : []),
            ...(native ? itemTools(port, files, project, projects.itemResources, meta.baseline,meta.files) : []),
          ];
          const materials:Tool[]=[];
          if(canUseAssets&&assetRequest)materials.push(requestMaterialAccess(assetRequest));
          if(canUseAssets)materials.push(externalAssets(assets,meta.images,assetRequest,meta.visual));
          if(importTexture)materials.push(textureImport(port,files,meta.files??[],meta.images,assets,assetRequest));
          // A real named scope gets immediate discovery, never at the cost of
          // inflating unrelated research prompts with all material tools.
          if(assets||assetRequest?.candidate)tools.unshift(...materials);else tools.push(...materials);
          return catalog.locations ? libraryTools(tools,projects,project.id,workspace) : tools;
        },
      };
    },
  };
}
