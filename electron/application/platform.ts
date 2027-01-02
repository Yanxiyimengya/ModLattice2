import type { Projection } from './projection';
import type { ArtworkUpdate, ProjectInfo, ProjectSettings } from './contracts';
import type { ArchiveListing, ArchiveSelection, PackageSource, PublicationReport, OutputRequest } from './artifacts';
import { failure } from '../i18n';
import type { BuildProfile, BuildResult, ProjectSnapshot, ProjectStore, ProjectEdit } from '../kernel';
import type { JavaVersion, Loader, PlatformChange, PortableContent } from './itemTargets';

export interface LogicalChange {
  path:string;
  hash:string|null;
  data:Uint8Array|null;
}
export interface LogicalLocation { id:string; owner:string; member:string }
export interface ProjectionOptions {
  profileId:string;
  common?:readonly string[];
  creationScope?:'common'|'java';
  artwork?:ArtworkUpdate;
  moves?:readonly {from:string;to:string}[];
}
export interface PublishOptions {
  target:string;
  reproducible:boolean;
  review:boolean;
  request:OutputRequest;
}
export interface PlatformWorkspace {
  filesystem(): import('../vfs/filesystem').ProjectVfs;
  project(root:string,profileId:string):ProjectInfo;
  locations():ReadonlyMap<string,LogicalLocation>;
  logicalHashes(base?:ProjectSnapshot,profileId?:string):ReadonlyMap<string,string>;
  mount(root:string,profileId:string):Promise<ProjectInfo>;
  update(root:string,previous:ProjectSnapshot,profileId:string):Promise<ProjectInfo>;
  verify(root:string,base:ProjectSnapshot,profileId:string):Promise<void>;
  verifyMount(root:string,base:ProjectSnapshot,profileId:string):Promise<boolean|void>;
  ownership?(root:string):ReadonlyMap<string,string>;
  preview(changes:readonly LogicalChange[],base:ProjectSnapshot,options:ProjectionOptions):ProjectSnapshot;
  commit(label:string,changes:readonly LogicalChange[],base:ProjectSnapshot,options:ProjectionOptions):Promise<ProjectSnapshot>;
  build(profileId:string,options:{fresh:boolean}):Promise<BuildResult>;
  clear():Promise<number>;
  output?(profileId:string):OutputRequest;
  packageMounted?(root:string,profileId:string,options:PublishOptions):Promise<Published>;
  package?(profileId:string,options:PublishOptions):Promise<Published>;
  stageOutput?<T>(profileId:string,fresh:boolean,consume:(project:ProjectInfo, variants:ReadonlyMap<string,string>)=>Promise<T>):Promise<{value:T}>;
}

interface Published {
    bytes:Uint8Array; extension:string; report:PublicationReport; stats?:BuildResult['stats']; archiveHit?:boolean;
}

export interface ProjectPlatform {
  readonly shared?:{
    read(snapshot:ProjectSnapshot,loader:Loader,mc?:JavaVersion):PortableContent;
    edit(snapshot:ProjectSnapshot,request:PlatformChange):{edits:ProjectEdit[];affected:string[]};
  };
  readonly id:string;
  readonly workbench?:boolean;
  readonly emptyDirectories?:readonly string[];
  accepts(profile:BuildProfile):boolean;
  // A registered adapter may still open a profile that needs correction.
  canBuild?(profile:BuildProfile):boolean;
  attach(store:ProjectStore,cache:string):PlatformWorkspace;
  inspect(root:string):Promise<ProjectInfo>;
  check(info:ProjectInfo):void;
  outputName?(name:string,request:OutputRequest):string;
  blockedReport?(error:unknown):(PublicationReport & {errors:number})|undefined;
  importDirectory?(destination:string,source:ProjectInfo):Promise<ProjectStore>;
  template?(kind?:string):Omit<ProjectSettings,'name'>|undefined;
  listArchive?(source:PackageSource):Promise<ArchiveListing>;
  selectArchive?(archive:PackageSource,member?:number):Promise<{type:ProjectSettings['type']; selection:ArchiveSelection}>;
  createTemplate?(folder:string,settings:ProjectSettings,archive?:PackageSource,selection?:ArchiveSelection):Promise<ProjectInfo>;
  editSettings?(root:string,hash:string|null,settings:ProjectSettings):Promise<void>;
}

// The composition root supplies a fixed list. Neither the project file nor
// a protocol caller can select a module, a path, or a process to execute.
export class PlatformRegistry<Driver extends ProjectPlatform=ProjectPlatform> {
  readonly #drivers=new Map<string,Driver>();
  constructor(readonly defaultId:string,drivers:readonly Driver[]) {
    for (const driver of drivers) {
      if (!driver.id || this.#drivers.has(driver.id)) throw failure('errors.targetUnsupported');
      this.#drivers.set(driver.id,driver);
    }
    this.require(defaultId);
  }
  require(id=this.defaultId):Driver {
    const driver=this.#drivers.get(id);
    if (!driver) throw failure('errors.targetUnsupported');
    return driver;
  }
  supports(profile:BuildProfile):boolean {
    const driver=this.#drivers.get(profile.platform);
    return driver?.accepts(profile)===true && (driver.canBuild?.(profile)??true);
  }
  forProfile(snapshot:ProjectSnapshot,id:string):ProjectPlatform {
    const profile=snapshot.profiles.get(id);
    const driver=profile && this.#drivers.get(profile.platform);
    if (!driver || !driver.accepts(profile)) throw failure('errors.targetUnsupported');
    return driver;
  }
}

export interface Lease { root:string; identity:string; parent?:string }
export interface WorkspaceHost {
  readonly cache:string;
  readonly platforms:PlatformRegistry;
  inside(root:string,file:string):boolean;
  register(view:Projection):()=>void;
  updateProjection<T>(view:Projection,action:()=>Promise<T>):Promise<T>;
  checkPermit(root:string,revision:number,changes:readonly LogicalChange[]):boolean;
  native(root:string):Promise<boolean>;
  open(root:string):Promise<ProjectStore>;
  label(root:string):string;
  scratch():Promise<Lease>;
  child(root:string,parent:string):Promise<Lease>;
  verify(lease:Lease):Promise<void>;
  logical(root:string,file:string):string;
  destination(folder:string,name:string):Promise<string>;
  reserve(destination:string):Promise<void>;
  discardEmpty(root:string):Promise<void>;
  release(lease:Lease,hashes:ReadonlyMap<string,string>,directories?:readonly string[],ownership?:ReadonlyMap<string,string>):Promise<void>;
}
