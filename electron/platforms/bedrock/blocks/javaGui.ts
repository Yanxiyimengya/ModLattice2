import path from 'node:path';
import {readBytes} from '../../../files';
import {pngSize} from '../../../texture';
import {readFileSync,statSync} from 'node:fs';
import {homedir} from 'node:os';

export function installedVisuals(){
  if(process.env.MODLATTICE_JAVA_26_3)return;
  const root=path.join(process.env.LOCALAPPDATA||path.join(homedir(),'.cache'),'ModLattice2','references');
  try{
    const key=readFileSync(path.join(root,'active-java'),'utf8');
    if(!/^java-[a-f0-9]{40}-1$/.test(key))return;
    const dir=path.join(root,key);
    if(statSync(path.join(dir,'inventory.zip')).isFile()&&statSync(path.join(dir,'resources/assets/minecraft/models/block')).isDirectory())return dir;
  }catch{/* An optional import may be absent on a fresh installation. */}
}

// GUI previews only use the local Java reference, never project texture paths.
export function javaAssets() {
  const local = process.env.MODLATTICE_JAVA_26_3;
  const root = local && path.isAbsolute(local) && !local.toLowerCase().endsWith('.jar')
    ? local : installedVisuals()??'D:/GitRepository/MinecraftJavaReference-26.3';
  return path.join(root,'resources/assets/minecraft');
}

const sizes = {
  'hud/hotbar': [182,22],
  'hud/hotbar_selection': [24,23],
  'container/slot': [18,18],
  'container/slot_highlight_back': [24,24],
  'container/slot_highlight_front': [24,24],
} as const;

export async function guiSprite(name:keyof typeof sizes) {
  const bytes = await readBytes(path.join(javaAssets(),'textures/gui/sprites',name+'.png'),64<<10);
  const {width,height} = pngSize(bytes);
  const [w,h] = sizes[name];
  if (width !== w || height !== h) throw Error('GUI sprite dimensions');
  return 'data:image/png;base64,'+bytes.toString('base64');
}
