import {mkdtemp,realpath} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {readBytes,writeDisk} from '../../files';
import {failure,type Text} from '../../i18n';
import {inside,requireOutsideProjects} from './writes';

type Batch={files:{name:string;bytes:Uint8Array}[];issues:Text[];verify:()=>Promise<void>};

export async function exportParent(directory=''){
  const root=await realpath(process.env.ML_EXPORT_DIR||tmpdir());
  const parent=await realpath(path.resolve(root,directory));
  if(root!==parent&&!inside(root,parent))throw failure('errors.outside');
  requireOutsideProjects(parent);
  return parent;
}

// Create a unique release folder. Never let a caller choose an executable name.
export async function publishItems(batch:Batch,destination:string,current=()=>{}){
  const parent=await realpath(destination);
  requireOutsideProjects(parent);
  await batch.verify();
  current();
  const folder=await mkdtemp(path.join(parent,'ModLattice-'));
  for(const {name,bytes} of batch.files){
    if(!/^[a-z0-9_.-]+\.(jar|mcaddon)$/.test(name))throw failure('errors.relative');
    current();
    const file=path.join(folder,name);
    requireOutsideProjects(file);
    if((await writeDisk(file,Buffer.from(bytes),null)).status==='changed')throw failure('errors.exportExists');
    current();
    if(!(await readBytes(file,bytes.length)).equals(bytes))throw failure('native.outputChanged');
  }
  return {folder,files:batch.files.map(f=>f.name),issues:batch.issues};
}
