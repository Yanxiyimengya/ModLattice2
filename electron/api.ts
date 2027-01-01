import type { Target } from './platforms/bedrock/compatibility/target';
import type { ArchiveListing, ArchiveSelection } from './platforms/bedrock/archive';
import type { AssetInput, AssetOffer, Catalog, CreateInput } from './platforms/bedrock/bedrock';
import type * as Application from './application/contracts';
import type {
  DiskFile, ProjectBuild, ProjectBuildRequest, ProjectChange, ProjectHistoryAction, Resource, SaveResult,
} from './application/contracts';

export { recentId } from './hosts/application/historyPath';
export type { DiskFile, ProjectBuild, ProjectBuildRequest, ProjectChange, ProjectHistoryAction, Resource, SaveResult };

export type AgentPlatform = import('./platforms/bedrock/agent/contract').BedrockId;
export type AgentCommit = import('./agent/protocol').Commit<AgentPlatform>;
export type AgentEvent = import('./agent/protocol').Event<AgentPlatform>;

export type Theme = 'dark' | 'light';
export const creatorDocs = 'https://learn.microsoft.com/zh-cn/minecraft/creator/';
export type CloseNotice = 'close.unavailable' | 'close.switching';
export type WindowCommand = 'minimize' | 'maximize' | 'fullscreen' | 'quit';

// Desktop settings use the registered workbench's exact optional fields.
type DesktopOptions = Pick<Target,'experiments'>;
export type ProjectSettings = Application.ProjectSettings & DesktopOptions;
export type ProjectInfo = Application.ProjectInfo & DesktopOptions;
export type RecentProject = Application.RecentProject & DesktopOptions;
export interface ProjectZipPreview {
  id: string;
  project: ProjectInfo;
  name: string;
  files: number;
  bytes: number;
}
export type ProjectSession = Application.ProjectSession<RecentProject>;
export type ProjectHistory = Application.ProjectHistory<ProjectInfo>;

// Private invoke result. The preload restores the cancelled promise locally.
export interface CancelledRead {
  channel: import('./application/sessionRead').ReadChannel;
  cancelledSession: string;
  error: string;
}

export interface Desktop extends Application.RecentOperations<RecentProject> {
  readonly pathStyle: import('./hosts/application/historyPath').PathStyle;
  nativeAssetPath(file: File): string;
  agent(input: import('./agent/protocol').Request): Promise<import('./agent/protocol').Reply>;
  onAgent(callback: (session: string, event: AgentEvent) => void): () => void;
  runtime(session: string, request: import('./runtime/protocol').Request): Promise<import('./runtime/protocol').Snapshot>;
  pickRuntimeFolder(session: string, target: import('./runtime/protocol').TargetId): Promise<string | null>;
  saveRuntimeLog(session: string, log: import('./runtime/protocol').SessionLog): Promise<boolean>;
  onRuntime(callback: (event: import('./runtime/protocol').RuntimeEvent) => void): () => void;
  language(session: string, message: import('./language/protocol').Message): Promise<unknown>;
  onLanguage(callback: (event: import('./language/protocol').Publication) => void): () => void;
  plugins(request:import('./application/extensions').PluginUpdate):Promise<import('./application/extensions').PluginInfo[]>;
  pluginAction(session:string,request:import('./application/extensions').PluginAction):Promise<import('./application/extensions').PluginReply>;
  systemLanguages(): Promise<string[]>;
  scriptReference(target:import('./application/scriptHelp').ReferenceTarget):Promise<import('./application/scriptHelp').ScriptReference>;
  scriptManual(request:import('./application/scriptHelp').ManualRequest):Promise<import('./application/scriptHelp').ManualResult|null>;
  setInterfaceLocale(locale: import('./i18n').Locale): Promise<void>;
  defaultFolder(): Promise<string>;
  setDefaultFolder(folder: string | null): Promise<string>;
  setZoom(percent: number): Promise<void>;
  pickFolder(purpose: 'target' | 'open'): Promise<string | null>;
  pickProjectZip(): Promise<ProjectZipPreview | null>;
  importProject(id: string, target: { folder: string; name: string } | null): Promise<RecentProject | null>;
  pickPackage(): Promise<{name:string;listing:ArchiveListing} | null>;
  projectTarget(folder: string, name: string, reserved: string[]): Promise<{ name: string; path: string } | null>;
  revealFolder(folder: string): Promise<'opened' | 'parent' | 'unavailable'>;
  setTheme(theme: Theme): Promise<void>;
  windowCommand(command: WindowCommand): Promise<void>;
  createProject(folder: string, settings: ProjectSettings, archive?: string, selection?:ArchiveSelection): Promise<ProjectSession>;
  startupProject():Promise<ProjectSession|null>;
  openProject(folder: string): Promise<ProjectSession>;
  editProject(folder: string, hash: string | null, settings: ProjectSettings): Promise<ProjectInfo>;
  closeProject(session: string): Promise<void>;
  projectHistory(session: string, action: ProjectHistoryAction): Promise<ProjectHistory>;
  projectBuild(session: string, request: ProjectBuildRequest): Promise<ProjectBuild>;
  listResources(session: string): Promise<(Resource & {resourceId?:string})[]>;
  lootResources(session: string): Promise<import('./platforms/bedrock/loot/resources').Library>;
  stockItemPreview(session:string,id:string):ReturnType<typeof import('./platforms/bedrock/items/overrideSource').stockPreview>;
  importOriginal(session:string,input:import('./platforms/bedrock/native/original').OriginalInput):Promise<string>;
  catalog(session: string): Promise<Catalog & { entries: Resource[]; revision?: number }>;
  references(session: string, query: import('./platforms/bedrock/references/graph').ReferenceQuery): Promise<import('./platforms/bedrock/references/graph').ReferenceReport>;
  moveAssets(session: string, moves: import('./platforms/bedrock/references/move').Move[], baseline: import('./platforms/bedrock/references/move').MoveBaseline): Promise<void>;
  reviewMove(session:string, moves:import('./platforms/bedrock/references/move').Move[], baseline:import('./platforms/bedrock/references/move').MoveBaseline):Promise<import('./platforms/bedrock/references/move').MoveReview>;
  languageSync(session:string,pack:import('./platforms/bedrock/languages').LanguagePack,action:import('./platforms/bedrock/languages').LanguageAction,stamp?:string):Promise<import('./platforms/bedrock/languages').LanguageReview>;
  saveLanguages(session: string, update: import('./platforms/bedrock/localization').LanguageUpdate): Promise<string[]>;
  projectLocalization(session:string):Promise<import('./application/localization').ProjectLocalizationView>;
  saveProjectLocalization(session:string,update:import('./application/localization').ProjectLocalizationUpdate):Promise<string[]>;
  projectLanguageSync(session:string,action:import('./application/localization').ProjectLanguageAction,stamp?:string):Promise<import('./application/localization').ProjectLanguageReview>;
  organize(session: string, change: import('./platforms/bedrock/folders').Organize, baseline: string | null): Promise<void>;
  changePlatforms(session:string,request:import('./application/itemTargets').PlatformChange):Promise<string[]>;
  createContent(session: string, input: CreateInput): Promise<string>;
  copySubpack(session:string, folder:string, source:string, sourceHash:string, manifestHash:string):Promise<string>;
  importAssets(session:string,offers:readonly AssetOffer[]):Promise<({path:string}|{error:import('./i18n').Message})[]>;
  importAsset(session: string, input: AssetInput | {name:string; appearance:string}): Promise<string>;
  originalAsset(session: string, path: string, importsHash: string): Promise<string>;
  updateAttachment(session: string, binding: import('./platforms/bedrock/attachments').Binding): Promise<string>;
  previewCache(session: string, key: string, payload?: Uint8Array|null): Promise<Uint8Array | null>;
  registerIcon(session: string, path: string, atlasHash: string | null, draft?: boolean): Promise<string>;
  registerTerrain(session: string, path: string, hash: string | null, draft?: boolean): Promise<string>;
  changeAsset(session: string, path: string, hash: string, destination: string | null, importsHash: string | null, atlasHash: string | null, terrainHash?: string | null): Promise<void>;
  exportPackage(session: string, target: string, output?:import('./platforms/bedrock/compatibility/report').PackageRequest, expectedHash?:string): Promise<string | null>;
  exportItems(session:string,version:string,targets:import('./application/itemTargets').ItemTarget[]):
    Promise<{folder:string;files:string[];issues:import('./i18n').Text[]}|null>;
  checkPackage(session: string, target: string, review?:boolean, output?:import('./platforms/bedrock/compatibility/report').PackageRequest): Promise<import('./platforms/bedrock/compatibility/report').PackCheck>;
  previewScene(session:string,request:import('./platforms/bedrock/world/types').PreviewRequest):Promise<import('./platforms/bedrock/world/types').PreviewResult>;
  worldScene(session:string,request:import('./platforms/bedrock/world/types').SceneRequest):Promise<import('./platforms/bedrock/world/types').SceneResponse>;
  readDocument(session: string, path: string): Promise<DiskFile>;
  readPixels(session:string, path:string): Promise<{disk:DiskFile;rgba:Uint8Array}>;
  savePixels(session:string, path:string, hash:string, rgba:Uint8Array): Promise<DiskFile | null>;
  scriptImports(session:string,source:string):Promise<string[]>;
  saveScripts(session:string,files:{path:string;content:string;hash:string}[]):Promise<{hash:string;bytes:number}[]>;
  saveDocument(session: string, path: string, content: string, hash: string | null,
    scope?: boolean | import('./platforms/bedrock/references/textures').ResourceSave): Promise<SaveResult>;
  onProjectChange(callback: (change: ProjectChange) => void): () => void;
  onWindowVisibility(callback: (visible: boolean) => void): () => void;
  onCloseNotice(callback: (key: CloseNotice) => void): () => void;
  onCloseRequest(callback: (session: string) => Promise<boolean>): () => void;
  onWorldClose(callback: () => void): () => void;
}
