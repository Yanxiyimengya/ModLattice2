import {dialog,type BrowserWindow} from 'electron';
import path from 'node:path';
import {publishItems} from './hosts/application/publish';
import {realpath} from 'node:fs/promises';
import {display,failure,msg,type Locale,type Text} from './i18n';
import {writeDisk} from './files';
import {requireOutsideProjects,sourceRoot} from './hosts/application/writes';

type Package = {extension:string;bytes:Uint8Array;name:string;root:string;verify?:()=>Promise<void>};

export async function saveItems(win:BrowserWindow,locale:Locale,batch:{
  files:{name:string;bytes:Uint8Array}[];issues:Text[];verify:()=>Promise<void>;
}) {
  if(!batch.files.length)return {folder:'',files:[],issues:batch.issues};
  const selection=await dialog.showOpenDialog(win,{
    title:display(msg('studio.sharedExport'),locale),properties:['openDirectory','createDirectory']
  });
  if(selection.canceled||!selection.filePaths[0])return null;
  return publishItems(batch,selection.filePaths[0]);
}
// Only an interactive native selection can choose a destination. Neither IPC
// caller nor model arguments can provide a filename or replace an existing file.
export async function savePackage(win:BrowserWindow,locale:Locale,pkg:Package,guard?:()=>void) {
  const {extension,bytes,name}=pkg;
  const root=sourceRoot(pkg.root);
  const selection=await dialog.showSaveDialog(win,{
    title:display(msg('commands.export'),locale),buttonLabel:display(msg('native.export'),locale),
    defaultPath:path.join(path.dirname(root),name+'.'+extension),
    filters:[{name:'Minecraft',extensions:[extension]}],
  });
  if (selection.canceled || !selection.filePath) return null;
  const file=path.join(await realpath(path.dirname(selection.filePath)),path.basename(selection.filePath));
  requireOutsideProjects(file);
  const relative=path.relative(await realpath(root),file);
  if (!relative.startsWith('..'+path.sep) && !path.isAbsolute(relative)) throw failure('errors.outside');
  if (!file.toLowerCase().endsWith('.'+extension)) throw failure('native.extension',{extension});
  await pkg.verify?.();
  guard?.();
  const result=await writeDisk(file,Buffer.from(bytes),null);
  if (result.status==='changed') throw failure('errors.exportExists');
  return file;
}
