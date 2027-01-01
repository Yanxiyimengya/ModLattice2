import { safeStorage } from 'electron';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { check, Fault } from './node/data';
import { secureStorage } from './preferences';
import type { ProjectHistoryLocation } from './ports';

const format='modlattice.agent.history/1';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const regular=(file:string,directory=false,optional=false)=>{
  const st=lstatSync(file,{bigint:true,throwIfNoEntry:false});
  if(!st && optional)return;
  check(st && !st.isSymbolicLink() && (directory?st.isDirectory():st.isFile()&&st.nlink===1n)
    && relative(file,realpathSync.native(file))==='','denied');
  return st;
};
const stamp=(st:{dev:bigint;ino:bigint;birthtimeNs:bigint})=>[st.dev,st.ino,st.birthtimeNs].join(':');
function blob(file:string) {
  const before=regular(file)!;
  check(before.size>0n && before.size<=16_384n,'corrupt');
  const fd=openSync(file,'r');
  try {
    const st=fstatSync(fd,{bigint:true});
    check(stamp(st)===stamp(before) && st.size===before.size && st.nlink===1n,'denied');
    return readFileSync(fd);
  } finally {closeSync(fd);}
}
function unwrap(file:string,id:string):Buffer {
  let data:unknown;
  try {data=JSON.parse(safeStorage.decryptString(blob(file)));} catch {throw new Fault('corrupt');}
  check(data && typeof data==='object' && 'format' in data && data.format===format
    && 'id' in data && data.id===id && 'key' in data && typeof data.key==='string','scope_changed');
  const key=Buffer.from(data.key,'base64');
  check(key.length===32,'corrupt');
  return key;
}
// Only the projection, never a renderer request or project member, supplies the
// source directory and the validated native manifest ID. Keys are OS-protected;
// copying the directory is not a credential/authorization transfer.
export function openProjectArchive(execution:string,source?:ProjectHistoryLocation) {
  if(!secureStorage())return {db:new DatabaseSync(':memory:'),key:randomBytes(32),
    id:source?.id??execution,guard:()=>{}};
  check(source?.id && uuid.test(source.id) && isAbsolute(source.root),'scope_changed');
  const {root,id}=source as {root:string;id:string};
  const rootId=stamp(regular(root,true)!);
  const dir=join(root,'.agent');
  let created=false;
  try {mkdirSync(dir,{mode:0o700});created=true;}
  catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
  const dirId=stamp(regular(dir,true)!);
  if(created && process.platform==='win32') {
    // A leading dot hides the sidecar in the workbench, not in Windows Explorer.
    // The OS utility receives a fixed argument vector; never run a project command.
    execFileSync(join(process.env.SystemRoot || 'C:\\Windows','System32','attrib.exe'),['+H',dir],
      {windowsHide:true,stdio:'ignore',timeout:5000});
  }
  const file=join(dir,'history.sqlite'),wrapped=join(dir,'history.key');
  const checkPaths=()=>{
    check(stamp(regular(root,true)!)===rootId && stamp(regular(dir,true)!)===dirId,'scope_changed');
    for(const suffix of ['-journal','-wal','-shm'])regular(file+suffix,false,true);
  };
  checkPaths();
  const existing=regular(file,false,true);
  if(!regular(wrapped,false,true)) {
    check(!existing,'corrupt'); // Never replace a missing key for an existing archive.
    const secret=randomBytes(32);
    try {
      const sealed=safeStorage.encryptString(JSON.stringify({format,id,key:secret.toString('base64')}));
      try {
        const fd=openSync(wrapped,'wx',0o600);
        try {writeFileSync(fd,sealed);fsyncSync(fd);} finally {closeSync(fd);}
      } catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
    } finally {secret.fill(0);}
  }
  const keyId=stamp(regular(wrapped)!),key=unwrap(wrapped,id);
  try {
    if(!existing) {
      try {closeSync(openSync(file,'wx',0o600));}
      catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
    }
    const fileId=stamp(regular(file)!);
    const guard=()=>{checkPaths();check(stamp(regular(file)!)===fileId && stamp(regular(wrapped)!)===keyId,'scope_changed');};
    guard();
    const db=new DatabaseSync(file,{allowExtension:false,enableDoubleQuotedStringLiterals:false,timeout:1500});
    try {guard();return {db,key,id,guard};} catch(error){db.close();throw error;}
  } catch(error){key.fill(0);throw error;}
}
