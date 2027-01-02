import type { Resource } from '../application/contracts';
import { safeName } from '../serialization/names';
import { failure } from '../i18n';
import { findNodeAtLocation, parseTree } from 'jsonc-parser';

/** A mount is supplied by a trusted storage adapter, never by an IPC caller.
 * Root and prefix are relative directory prefixes, including their final slash. */
export interface Mount {
  id:string;
  root:string;
  prefix:string;
  directories?:readonly string[];
  /** Map a storage namespace to a virtual directory. */
  names?:Readonly<Record<string,string>>;
  privateRoots?:readonly string[];
}
export interface Location {id:string;owner:string;member:string}
export interface FileLink {field:(string|number)[];target:string;token:string}
const fold=(path:string)=>path.normalize('NFC').toLowerCase();
export function validPath(path:unknown):path is string {
  if(typeof path!=='string'||path.length>32768||!path.startsWith('/'))return false;
  const parts=path.slice(1).split('/');
  return parts.length<=64 && parts.every(s=>safeName(s)&&
    !/^(?:\.git|\.svn|\.agent|node_modules|\.lattice|\.lattice-tmp-.*)$/i.test(s));
}
function invalid():never {throw failure('errors.relative');}
function check(path:string) {if(!validPath(path))invalid();}

/** Immutable per-revision index. Identity, presentation and storage addresses
 * are deliberately independent. Resolution does not touch the OS filesystem. */
export class ProjectVfs {
  readonly #files = new Map<string,Resource>();
  readonly #sources = new Map<string,string>();
  readonly #paths = new Map<string,string>();
  readonly #ids = new Map<string,string>();
  readonly #names = new Map<string,string>();
  readonly #links:ReadonlyMap<string,readonly FileLink[]>;
  readonly #mounts:readonly Mount[];
  constructor(locations:ReadonlyMap<string,Location>,mounts:readonly Mount[]=[{id:'root',root:'',prefix:''}],
    links:ReadonlyMap<string,readonly FileLink[]>=new Map()) {
    this.#links=links;
    this.#mounts=mounts.map(m=>({...m,directories:m.directories?.slice(),privateRoots:m.privateRoots?.slice(),names:{...m.names}}));
    const members=new Map(this.#mounts.map(m=>[m.id,m]));
    for(const [source,location] of locations){
      const mount=members.get(location.member);
      if(!mount||!source.startsWith(mount.root)||this.#ids.has(location.id))invalid();
      const local=source.slice(mount.root.length);
      const top=local.split('/')[0];
      if(mount.privateRoots?.some(p=>p===top||p===local))continue;
      const name=mount.names&&Object.hasOwn(mount.names,top)?mount.names[top]+local.slice(top.length):local;
      const path='/'+mount.prefix+name;
      check(path);
      this.#insert({path,folder:false,resourceId:location.owner,fileId:location.id});
      this.#ids.set(location.id,path);
      this.#paths.set(source,path);
      this.#sources.set(path,source);
    }
  }

  #insert(file:Resource) {
    const parts=file.path.split('/');
    let path='';
    for(const part of parts.slice(1)){
      path+='/'+part;
      const key=fold(path),existing=this.#names.get(key);
      if(existing){
        if(existing!==path||path===file.path||!this.#files.get(path)?.folder)invalid();
        continue;
      }
      this.#names.set(key,path);
      this.#files.set(path,Object.freeze(path===file.path?file:{path,folder:true}));
    }
  }
  list():Resource[]{return [...this.#files.values()].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);}
  byId(id:string){return this.#ids.get(id);}
  path(source:string){return this.#paths.get(source);}
  lookup(path:string){return this.#files.get(path);}

  // Expose linked JSON fields as paths, preserving all unrelated bytes.
  // Reverse an unchanged reference to its exact token, including custom aliases.
  text(path:string,source:string,direction:'read'|'write'){
    const id=this.lookup(path)?.fileId;
    const links=id?this.#links.get(id):undefined;
    if(!links?.length)return source;
    const tree=parseTree(source.replace(/^\uFEFF/,' '));
    if(!tree)return source;
    const edits:{offset:number;length:number;value:string}[]=[];
    for(const link of links){
      const address=this.byId(link.target);
      const node=findNodeAtLocation(tree,link.field);
      if(!address||node?.type!=='string')continue;
      const native=JSON.parse(link.token);
      if(node.value!==(direction==='read'?native:address))continue;
      edits.push({offset:node.offset,length:node.length,value:direction==='read'?JSON.stringify(address):link.token});
    }
    for(const edit of edits.sort((a,b)=>b.offset-a.offset))
      source=source.slice(0,edit.offset)+edit.value+source.slice(edit.offset+edit.length);
    return source;
  }

  resolve(path:string,create=false):string {
    check(path);
    const source=this.#sources.get(path);
    if(source)return source;
    if(!create||this.#files.has(path))invalid();
    const parts=path.slice(1).split('/');
    for(let i=1;i<=parts.length;i++){
      const parent='/'+parts.slice(0,i).join('/');
      const match=this.#names.get(fold(parent));
      if(match&&(parent!==match||!this.#files.get(match)?.folder))throw failure('errors.targetExists');
    }
    const candidates:string[]=[];
    for(const m of this.#mounts){
      if(!path.startsWith('/'+m.prefix))continue;
      const name=path.slice(1+m.prefix.length);
      if(!name)continue;
      const mapping=Object.entries(m.names??{}).find(([,value])=>name===value||name.startsWith(value+'/'));
      const top=name.split('/')[0];
      if(!mapping&&(m.directories&&!m.directories.includes(top)||m.names&&Object.hasOwn(m.names,top)))continue;
      const local=mapping?mapping[0]+name.slice(mapping[1].length):name;
      if(!m.privateRoots?.some(p=>p===local.split('/')[0]||p===local))candidates.push(m.root+local);
    }
    if(candidates.length!==1)invalid();
    const target=candidates[0];
    check('/'+target);
    if(this.#paths.has(target))throw failure('errors.targetExists');
    return target;
  }
}
