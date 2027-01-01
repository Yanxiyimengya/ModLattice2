import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { checkEntry, missing, readBytes } from '../../../files';
import { failure } from '../../../i18n';
import type { Files, Pack } from './packs';
import type { TestWorld, Target } from './types';

export function newWorld(target: string, projectName: string, terrain: 'flat' | 'normal' = 'flat'): TestWorld {
  const id = randomBytes(8).toString('base64').replaceAll('/', '-');
  // Keep the unique part visible even in the narrow world-card layout.
  return { id, target, terrain, name: 'ML2 ' + id.slice(0, 6) + ' · ' + [...projectName].slice(0, 11).join('') };
}

// Bedrock level.dat: storage version + payload length + unnamed LE NBT compound.
// This is a new offline creative world. The client initializes its own DB.
export function levelDat(name: string, terrain: TestWorld['terrain'] = 'flat') {
  const int = (n: number) => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
  const long = (n: number) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
  const string = (s: string) => {
    const b = Buffer.from(s);
    const size = Buffer.alloc(2);
    size.writeUInt16LE(b.length);
    return Buffer.concat([size, b]);
  };
  const tags: Buffer[] = [Buffer.from([10, 0, 0])];
  const tag = (type: number, key: string, value: Buffer) => tags.push(Buffer.from([type]), string(key), value);
  tag(8, 'LevelName', string(name));
  tag(8, 'baseGameVersion', string('*'));
  if (terrain === 'flat') tag(8, 'FlatWorldLayers', string(JSON.stringify({
    biome_id: 1, encoding_version: 6, world_version: 'version.post_1_18', structure_options: null,
    block_layers: [{ block_name: 'minecraft:bedrock', count: 1 }, { block_name: 'minecraft:dirt', count: 2 },
      { block_name: 'minecraft:grass', count: 1 }],
  }) + '\n'));
  tag(4, 'LastPlayed', long(Math.floor(Date.now() / 1000)));
  tag(4, 'RandomSeed', randomBytes(8));
  for (const [key, value] of Object.entries({
    GameType: 1, Generator: terrain === 'normal' ? 1 : 2, StorageVersion: 9, WorldVersion: 1, Difficulty: 0,
    SpawnX: 0, SpawnY: 32767, SpawnZ: 0, NetherScale: 8, XBLBroadcastIntent: 0, PlatformBroadcastIntent: 0,
  })) tag(3, key, int(value));
  for (const [key, value] of Object.entries({
    LANBroadcast: 0, LANBroadcastIntent: 0, MultiplayerGame: 0, MultiplayerGameIntent: 0,
    commandsEnabled: 1, hasBeenLoadedInCreative: 1, showcoordinates: 1, sendcommandfeedback: 1,
  })) tag(1, key, Buffer.from([value]));
  tags.push(Buffer.from([0]));
  const payload = Buffer.concat(tags);
  return Buffer.concat([int(9), int(payload.length), payload]);
}

const refs = { BP: 'world_behavior_packs.json', RP: 'world_resource_packs.json' };
const marker = '.ml2-test.json';
export async function planWorld(target: Target, world: TestWorld, owner: string, packs: Pack[]) {
  if (world.target !== target.key || !/^[A-Za-z0-9+-]{11}=$/.test(world.id)) throw failure('runtime.worldConflict');
  const directory = path.join(target.worlds, world.id);
  await checkEntry(target.worlds, true);
  const claim = JSON.stringify({ owner, target: target.key, id: world.id });
  const files: Files = { [marker]: Buffer.from(claim), 'levelname.txt': Buffer.from(world.name), 'level.dat': levelDat(world.name, world.terrain) };
  const roles = ['BP', 'RP'] as const;
  for (const role of roles) {
    const entries = packs.filter(p => p.role === role).map(p => ({ pack_id: p.uuid, version: p.version }));
    files[refs[role]] = Buffer.from(JSON.stringify(entries));
  }
  const existing = await checkEntry(directory, true).catch(error => { if (!missing(error)) throw error; });
  if (!existing) return { directory, files };
  // Never replace a world, even our own. The game owns all subsequent saves.
  const read = async (key: string) => (await readBytes(path.join(directory, key), 1024 * 1024)).toString('utf8');
  try {
    if (await read(marker) !== claim || (await read('levelname.txt')).trim() !== world.name) throw new Error();
    await checkEntry(path.join(directory, 'level.dat'), false);
    await checkEntry(path.join(directory, 'db'), true);
    for (const role of roles) {
      const expected = packs.filter(p => p.role === role);
      const rows = JSON.parse((await read(refs[role]).catch(error => {
        if (missing(error) && !expected.length) return '[]';
        throw error;
      })).replace(/^\uFEFF/, ''));
      if (!Array.isArray(rows) || rows.length !== expected.length || !expected.every(p =>
        rows.some(r => r.pack_id?.toLowerCase() === p.uuid && Array.isArray(r.version) && r.version.join('.') === p.version.join('.')))) {
        throw new Error();
      }
    }
  } catch { throw failure('runtime.worldConflict'); }
  return undefined;
}
