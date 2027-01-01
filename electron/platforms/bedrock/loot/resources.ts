import { array, read as readValue } from '../../../serialization/values';
import path from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { desktopIcons } from '../blocks/stockIcons';
import { guiSprite } from '../blocks/javaGui';
import { bedrockIcons } from '../blocks/bedrockIcons';
import { parse } from 'jsonc-parser';
import { vanillaItems, vanillaNames } from '../compatibility/vanilla';
import { context, release, sameSampleVersion, type TargetLike } from '../compatibility/target';
import { iconKey, itemTags, object } from '../bedrock';
import { terrainFile, terrainFiles } from '../blocks/materials';
import { containers, brewingPotions } from '../recipes/presets';
import { trimPotionSprite } from '../recipes/potionIcons';
import { checkEntry, projectFile, readBytes, readDisk, resources } from '../../../files';
import { pngSize } from '../../../texture';
import { references } from './references';

export interface Asset {
  kind: 'item' | 'loot' | 'trade';
  sourceKind?: 'item' | 'block';
  pack?:string;
  packName?:string;
  id: string;
  origin: 'vanilla' | 'dependency';
  image?: string;
  baked?: boolean;
  refs?: string[];
  itemTags?: string[];
}
export interface Library {
  assets: Asset[];
  entities?:{id:string;pack:string;packName:string}[];
  incomplete: boolean;
  potionIcons?: Record<string,string>;
  slotSprite?:string;
  slotHighlightBack?:string;
  slotHighlightFront?:string;
  slotSelection?:string;
}
const limit = 128 * 1024;

function image(bytes?: Uint8Array) {
  if (!bytes || bytes.length > limit) return;
  const size = pngSize(bytes);
  if (size.width <= 256 && size.height <= 256) return 'data:image/png;base64,' + Buffer.from(bytes).toString('base64');
}

type Vanilla = Pick<Library, 'assets' | 'potionIcons' | 'slotSprite' | 'slotHighlightBack' | 'slotHighlightFront' | 'slotSelection'>;
const vanillaCache = new Map<string, Promise<Vanilla>>();
function vanilla(input: TargetLike) {
  const version = JSON.stringify(context(input));
  const cached = vanillaCache.get(version);
  if (cached) return cached;
  const result = new Promise<Vanilla>((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { lootVersion: context(input) } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => resolve({ assets:[] }));
  });
  vanillaCache.clear();
  vanillaCache.set(version, result);
  return result;
}
async function vanillaAssets(input:TargetLike) {
  const {version} = context(input);
  const ids = new Set([...vanillaItems(input)].map(name => name.slice('minecraft:'.length)));
  const assets: Asset[] = [];
  const samples = process.env.MODLATTICE_BEDROCK_SAMPLES;
  const tag = samples && (await readJson(samples,'version.json'))?.latest?.version;
  const folder = tag && sameSampleVersion(release(version)?.sample??'',tag) ? samples : undefined;
  const rp = folder && path.join(folder, 'resource_pack');
  const atlas = rp ? await readJson(rp, 'textures/item_texture.json') : undefined;
  const terrain = rp ? await readJson(rp, 'textures/terrain_texture.json') : undefined;
  if (folder) await tables(path.join(folder,'behavior_pack'), 'vanilla', assets).catch(() => {});
  const native = await bedrockIcons(folder,version).catch(() => undefined);
  let stock;
  try { stock = await desktopIcons(ids,true); } catch { /* Local reference is optional. */ }
  const potionIcons = stock?.potionIcons ?? {};
  if (rp && atlas?.texture_data) await fillBedrockBottles(potionIcons,rp,atlas.texture_data);
  const trimmed = new Map<string,string>();
  for (const [id, url] of Object.entries(potionIcons)) {
    if (!trimmed.has(url)) {
      try {
        const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
        trimmed.set(url, image(trimPotionSprite(bytes)) ?? url);
      } catch { trimmed.set(url, url); }
    }
    potionIcons[id] = trimmed.get(url)!;
  }
  const bookAtlas: Record<string,string> = {
    book:'book_normal', enchanted_book:'book_enchanted', writable_book:'book_writable', written_book:'book_written',
  };
  for (const key of ids) {
    const potion = potionIcons['minecraft:'+key];
    if (potion) {
      assets.push({kind:'item',origin:'vanilla',id:'minecraft:'+key,image:potion});
      continue;
    }
    const baked = native?.icons[key+'.png'];
    const icon = baked ? {image:image(baked),baked:true} : stock?.result.get(key);
    if (icon?.baked) {
      assets.push({ kind:'item', origin:'vanilla', id:'minecraft:'+key, ...icon });
      continue;
    }
    const texture = terrainFile(atlas?.texture_data?.[key]) ?? terrainFile(atlas?.texture_data?.[bookAtlas[key]])
      ?? terrainFile(terrain?.texture_data?.[key]);
    const url = rp && texture ? await textureURL(rp, texture) : undefined;
    assets.push({ kind: 'item', origin: 'vanilla', id: 'minecraft:' + key, image: url ?? icon?.image });
  }
  const blocks=vanillaNames(input,'block');
  for (const asset of assets) if (asset.kind==='item') asset.sourceKind=blocks.has(asset.id)?'block':'item';
  const [slotSprite, slotHighlightBack, slotHighlightFront, slotSelection] = await Promise.all([
    guiSprite('container/slot').catch(() => undefined),
    guiSprite('container/slot_highlight_back').catch(() => undefined),
    guiSprite('container/slot_highlight_front').catch(() => undefined),
    guiSprite('hud/hotbar_selection').catch(() => undefined),
  ]);
  return {assets,potionIcons,slotSprite,slotHighlightBack,slotHighlightFront,slotSelection};
}
async function readJson(root: string, relative: string) {
  try { return parse((await readDisk(await projectFile(root, relative))).content); }
  catch { return; }
}
async function textureURL(root: string, relative: string) {
  if (!/^textures\/.+\.png$/i.test(relative)) return;
  try { return image(await readBytes(await projectFile(root, relative), limit)); }
  catch { return; }
}

// Machines with only the Bedrock samples can still use the native sprites.
// Resolve by atlas name, since effect indices can change between releases.
async function fillBedrockBottles(icons:Record<string,string>, rp:string, atlas:Record<string,unknown>) {
  const files = terrainFiles(atlas.potion_bottle_drinkable);
  const names:Record<string,string> = {
    water:'drinkable', awkward:'drinkable', mundane:'drinkable', thick:'drinkable', swiftness:'moveSpeed',
    slowness:'moveSlowdown', strength:'damageBoost', healing:'heal', harming:'harm', leaping:'jump',
    nightvision:'nightVision', fire_resistance:'fireResistance', water_breathing:'waterBreathing',
    turtle_master:'turtleMaster', slow_falling:'slowFall', wind_charged:'windCharged',
  };
  const loaded = new Map<string,string|undefined>();
  async function fill(id:string,file?:string) {
    if (!file || icons[id]) return;
    if (!loaded.has(file)) loaded.set(file,await textureURL(rp,file));
    const image = loaded.get(file);
    if (image) icons[id] = image;
  }
  for (const id of brewingPotions) {
    if (icons[id]) continue;
    const key = id.split(':').at(-1)!.replace(/^(long|strong)_/,'');
    await fill(id,files.find(f => f?.endsWith('/potion_bottle_'+(names[key] ?? key)+'.png')));
  }
  for (const [i,key] of ['drinkable','splash','lingering','empty'].entries())
    await fill(containers[i] ?? 'empty',terrainFile(atlas['potion_bottle_'+key]));
}
async function tables(root: string, origin: Asset['origin'], assets: Asset[], source?:Pick<Asset,'pack'|'packName'>) {
  const dir = path.join(root, 'loot_tables');
  const list = await resources(dir).catch(() => []);
  for (const entry of list) if (!entry.folder && entry.path.endsWith('.json')) {
    const data = await readJson(dir, entry.path);
    if (data) assets.push({ kind: 'loot', id: 'loot_tables/' + entry.path, origin, ...source, refs: references(data) });
  }
}

// Only directories already selected in the runtime profile. No renderer-supplied paths.
export async function lootResources(version: TargetLike, dirs: string[]): Promise<Library> {
  const assets: Asset[] = [];
  let incomplete = false;
  type Sprite = {root:string;file:string;pack:string;links:string[]};
  const icons = new Map<string,Sprite[]>();
  const pending:{row:Asset;key:string;links:string[]}[]=[];
  const entities:NonNullable<Library['entities']>=[];
  for (const [index,dir] of [...new Set(dirs)].entries()) {
    try {
      await checkEntry(dir, true);
      const manifest = await readJson(dir, 'manifest.json');
      const pack=typeof manifest?.header?.uuid==='string'?manifest.header.uuid:'pack-'+index;
      const packName=typeof manifest?.header?.name==='string'?manifest.header.name:path.basename(dir);
      const links:string[]=array(manifest?.dependencies).map(d=>readValue(d,'uuid')).filter(s=>typeof s==='string');
      if (array(manifest?.modules).some(m => readValue(m,'type') === 'resources')) {
        for (const kind of ['item','terrain']) {
          const atlas = await readJson(dir, 'textures/' + kind + '_texture.json');
          for (const [key, record] of Object.entries(atlas?.texture_data ?? {})) {
            const file = terrainFile(record);
            if (!file) continue;
            const id=kind+':'+key;
            const list=icons.get(id)??[];
            list.push({root:dir,file,pack,links});
            icons.set(id,list);
          }
        }
      }
      if (!array(manifest?.modules).some(m => readValue(m,'type') === 'data')) continue;
      await tables(dir, 'dependency', assets,{pack,packName});
      for (const folder of ['entities','trading']) {
        const base=path.join(dir,folder);
        for (const file of await resources(base).catch(()=>[])) {
          if (file.folder || !file.path.endsWith('.json')) continue;
          const data=await readJson(base,file.path);
          const id=data?.['minecraft:entity']?.description?.identifier;
          if (folder==='entities' && typeof id==='string') entities.push({id,pack,packName});
          if (folder==='trading' && Array.isArray(data?.tiers))
            assets.push({kind:'trade',id:'trading/'+file.path,origin:'dependency',pack,packName});
        }
      }
      const root = path.join(dir, 'items');
      for (const file of await resources(root).catch(() => [])) {
        if (file.folder || !file.path.endsWith('.json')) continue;
        const item = (await readJson(root, file.path))?.['minecraft:item'];
        if (object(item) && object(item.description) && typeof item.description.identifier === 'string') {
          pending.push({row:{id:item.description.identifier,origin:'dependency',kind:'item',sourceKind:'item',
            pack,packName,itemTags:itemTags(item.components)},key:'item:'+(iconKey(readValue(item,'components','minecraft:icon'))??''),links});
        }
      }
      const blockRoot = path.join(dir, 'blocks');
      for (const file of await resources(blockRoot).catch(() => [])) {
        if (file.folder || !file.path.endsWith('.json')) continue;
        const block = (await readJson(blockRoot,file.path))?.['minecraft:block'];
        if (typeof block?.description?.identifier !== 'string') continue;
        const faces = block.components?.['minecraft:material_instances'];
        const texture = (faces?.['*'] ?? faces?.north ?? faces?.up)?.texture;
        pending.push({row:{id:block.description.identifier,origin:'dependency',kind:'item',sourceKind:'block',pack,packName,itemTags:[]},
          key:'terrain:'+(typeof texture==='string'?texture:''),links});
      }
    } catch { incomplete = true; }
  }
  for (const {row,key,links} of pending) {
    const candidates=icons.get(key)??[];
    const paired=candidates.filter(sprite=>links.includes(sprite.pack)||sprite.links.includes(row.pack!));
    const sprite=paired.length===1?paired[0]:!paired.length && candidates.length===1?candidates[0]:undefined;
    if (sprite) row.image=await textureURL(sprite.root,sprite.file);
    assets.push(row);
  }
  const base = await vanilla(version).catch(():Vanilla => ({assets:[]}));
  return { ...base, assets: [...assets, ...base.assets], entities, incomplete: incomplete || !base.assets.length };
}
if (!isMainThread && workerData?.lootVersion) {
  vanillaAssets(workerData.lootVersion).then(items => parentPort!.postMessage(items));
}
