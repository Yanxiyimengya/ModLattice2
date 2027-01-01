import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rmdir, unlink, open } from 'node:fs/promises';
import { parse } from 'jsonc-parser';
import { checkEntry, digest, missing, readBytes, safeName } from '../../../files';
import type { DeploymentChecks } from '../../../runtime/adapter';
import { entry, fileHash, identity, readBytes as readContent } from '../../../hosts/node/files';
import { array, read } from '../../../serialization/values';
import { failure } from '../../../i18n';
import { filesHash, type Files, type Pack } from './packs';
import { validUUID } from '../native/manifest';
import { planWorld } from './world';
import { developmentFolders, type Target, type TestWorld } from './types';

export type Receipts = Record<string, string>;

const conflict = (folder: string) => failure('runtime.conflict', { path: folder });
const exists = async (folder: string) => checkEntry(folder, true).catch(error => { if (!missing(error)) throw error; });

interface Stamp { id: string; hash: string }
interface Tree {
  folders: Map<string, string>;
  files: Map<string, Stamp>;
}
interface Change {
  directory: string;
  files: Files;
  hash?: string;
  stage: string;
  backup: string;
  before?: Tree;
  recovery?: Files;
  staged?: Tree;
  moved?: boolean;
  installed?: boolean;
  world?: boolean;
}
const empty = (): Tree => ({ folders: new Map(), files: new Map() });
const maxFile = 64 * 1024 * 1024;
const maxPack = 256 * 1024 * 1024;
// Drain in-flight work on faults before any rollback may touch these paths.
async function batches<T>(items: readonly T[], task: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += 8) {
    const batch = await Promise.allSettled(items.slice(i, i + 8).map(task));
    for (const row of batch) if (row.status === 'rejected') throw row.reason;
  }
}

async function directory(folder: string, expected?: string) {
  const id = identity(await entry(folder, true));
  if (expected !== undefined && id !== expected) throw conflict(folder);
  return id;
}

async function verifyFile(file: string, expected: Stamp) {
  if (await fileHash(file, maxFile) !== expected.hash ||
      identity(await entry(file, false)) !== expected.id) throw conflict(file);
}

// Capture the exact objects belonging to an existing receipt once. Later checks
// stream the content and require both identity and bytes, even for same-size writes.
async function inspect(folder: string, expected: Tree | string, contents: Files = Object.create(null)) {
  const previous = typeof expected === 'string' ? undefined : expected;
  const captured = empty();
  let total = 0;
  async function visit(name: string) {
    const dir = path.join(folder, name);
    const before = await entry(dir, true);
    const id = identity(before);
    if (previous && id !== previous.folders.get(name)) throw conflict(dir);
    const children = await readdir(dir, { withFileTypes: true });
    if ((!children.length && !previous) || name.split('/').length > 64) throw conflict(dir);
    const pending: string[] = [];
    for (const child of children) {
      const key = name ? name + '/' + child.name : child.name;
      const file = path.join(folder, key);
      if (!safeName(child.name) || child.isSymbolicLink()) throw conflict(file);
      if (child.isDirectory()) { await visit(key); continue; }
      if (!child.isFile()) throw conflict(file);
      pending.push(key);
    }
    await batches(pending, async key => {
      const file = path.join(folder, key);
      const known = previous?.files.get(key);
      if (known) {
        await verifyFile(file, known);
        captured.files.set(key, known);
      } else {
        if (previous) throw conflict(file);
        const data = contents[key] = await readContent(file, maxFile, size => {
          if ((total += size) > maxPack) throw conflict(file);
        });
        captured.files.set(key, { id: identity(await entry(file, false)), hash: digest(data) });
      }
    });
    const after = await entry(dir, true);
    if (identity(after) !== id || before.ctimeNs !== after.ctimeNs || before.mtimeNs !== after.mtimeNs)
      throw conflict(dir);
    captured.folders.set(name, id);
  }
  await visit('');
  if (previous ? captured.files.size !== previous.files.size || captured.folders.size !== previous.folders.size :
    filesHash(contents) !== expected) throw conflict(folder);
  return captured;
}

function fileDigest(data: Uint8Array) {
  return digest(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
}

async function createFile(file: string, data: Uint8Array, hash = fileDigest(data)): Promise<Stamp> {
  const handle = await open(file, 'wx');
  try {
    const id = identity(await handle.stat({ bigint: true }));
    await handle.writeFile(data);
    await handle.sync();
    return { id, hash };
  } finally { await handle.close(); }
}

// Only remove entries witnessed by the transaction. A foreign addition, edit
// or replacement leaves the directory available for manual recovery.
async function discard(folder: string, expected: Tree) {
  const tree = await inspect(folder, expected);
  for (const [name, stamp] of tree.files) {
    const file = path.join(folder, name);
    await verifyFile(file, stamp);
    await unlink(file);
  }
  for (const [name, id] of tree.folders) {
    const dir = path.join(folder, name);
    await directory(dir, id);
    await rmdir(dir);
  }
}

async function stage(change: Change, signal?: AbortSignal) {
  const tree = empty();
  // Bind each file to the producer's receipt before yielding to any filesystem
  // operation. A mutated buffer must never mint a matching staged proof.
  if (change.hash && filesHash(change.files) !== change.hash) throw conflict(change.directory);
  const pending = Object.entries(change.files).map(([name, data]) => ({ name, data, hash: fileDigest(data) }));
  await mkdir(change.stage);
  tree.folders.set('', await directory(change.stage));
  change.staged = tree;
  let size = 0;
  for (const { name, data } of pending) {
    signal?.throwIfAborted();
    const parts = name.split('/');
    if (!parts.every(safeName) || parts.length > 65 || data.length > maxFile ||
        (size += data.length) > maxPack) throw conflict(name);
    let key = '';
    for (const part of parts.slice(0, -1)) {
      key = key ? key + '/' + part : part;
      const dir = path.join(change.stage, key);
      if (!tree.folders.has(key)) {
        await mkdir(dir);
        tree.folders.set(key, await directory(dir));
      }
    }
  }
  await batches(pending, async ({ name, data, hash }) => {
    signal?.throwIfAborted();
    const key = name.slice(0, Math.max(0, name.lastIndexOf('/')));
    await directory(path.join(change.stage, key), tree.folders.get(key));
    tree.files.set(name, await createFile(path.join(change.stage, name), data, hash));
  });
  if (change.world) {
    const db = path.join(change.stage, 'db');
    await mkdir(db);
    tree.folders.set('db', await directory(db));
  }
}

// If an I/O fault reports failure just after rename, recovery still needs to
// know whether the original directory actually crossed the transaction boundary.
async function transfer(from: string, to: string, tree: Tree, moved: () => void) {
  await inspect(from, tree);
  if (await exists(to)) throw conflict(to);
  try { await rename(from, to); }
  catch (error) {
    if ((await directory(to).catch(() => undefined)) === tree.folders.get('')) moved();
    throw error;
  }
  moved();
  await directory(to, tree.folders.get(''));
}

async function checkCollisions(target: Target, packs: Pack[]) {
  const ids = new Set(packs.flatMap(p => [p.uuid, ...p.modules]));
  for (const root of new Set([target.packs, path.dirname(target.worlds)])) {
    for (const group of [...Object.values(developmentFolders), 'behavior_packs', 'resource_packs']) {
      const base = path.join(root, group);
      if (!await exists(base)) continue;
      for (const entry of await readdir(base, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) throw conflict(path.join(base, entry.name));
        if (!entry.isDirectory()) continue;
        const folder = path.join(base, entry.name);
        if (packs.some(p => path.relative(folder, p.directory) === '')) continue;
        await checkEntry(folder, true);
        const file = await readBytes(path.join(folder, 'manifest.json'), 4 * 1024 * 1024)
          .catch(error => { if (!missing(error)) throw error; });
        if (!file) continue;
        const other:unknown = parse(file.toString('utf8').replace(/^\uFEFF/, ''));
        const uuids = [read(other,'header','uuid'), ...array(read(other,'modules')).map(m=>read(m,'uuid'))];
        if (uuids.some(id => typeof id === 'string' && ids.has(id.toLowerCase()))) throw conflict(folder);
      }
    }
  }
}


// Receipt paths are untrusted. Reconstruct each path under the detected installation.
export async function removeTestPacks(root:string,owner:string,receipts:Receipts) {
  if(!validUUID(owner))throw failure('errors.settingsChanged');
  await directory(root);
  const lock=path.join(root,'.ml2-deploy.lock');
  const token=await createFile(lock,Buffer.from(randomUUID())).catch(()=>{throw failure('runtime.lock',{path:lock});});
  const failed:string[]=[];
  try {
    for(const [dest,hash] of Object.entries(receipts)){
      const name=path.basename(dest),prefix='ML2_'+owner.slice(0,14)+'_';
      const folder=Object.values(developmentFolders).map(group=>path.join(root,group,name))
        .find(candidate=>candidate===dest);
      if(!folder||!name.startsWith(prefix)||!validUUID(name.slice(prefix.length))){
        failed.push(dest);
        continue;
      }
      try {
        await directory(path.dirname(folder));
        if(!await exists(folder))continue;
        const tree=await inspect(folder,hash);
        await discard(folder,tree);
      }catch{failed.push(folder);}
    }
  } finally {
    await verifyFile(lock,token);
    await unlink(lock);
  }
  if(failed.length)throw conflict(failed.join(', '));
}

export async function deploy(target: Target, world: TestWorld, owner: string, packs: Pack[], receipts: Receipts,
  commit: (next: Receipts, checks: DeploymentChecks) => Promise<void>, signal?: AbortSignal, beginCommit?: () => void) {
  signal?.throwIfAborted();
  const root = await directory(target.packs);
  const lock = path.join(target.packs, '.ml2-deploy.lock');
  const token = await createFile(lock, Buffer.from(randomUUID())).catch(() => {
    throw failure('runtime.lock', { path: lock });
  });
  const changes: Change[] = [];
  const live = new Map<string, Tree>();
  const next = { ...receipts };
  const temp = (dir: string) => path.join(dir, '.ml2-' + randomUUID());
  const warnings: string[] = [];
  let committed = false;
  try {
    await checkCollisions(target, packs);
    signal?.throwIfAborted();
    const creation = await planWorld(target, world, owner, packs);
    const worldPath = path.join(target.worlds, world.id);
    const existingWorld = creation ? undefined : await directory(worldPath);
    for (const pack of packs) {
      signal?.throwIfAborted();
      const { directory: dest, files, hash } = pack;
      await checkEntry(path.dirname(dest), true);
      let before: Tree | undefined;
      let recovery: Files | undefined;
      if (await exists(dest)) {
        const old = receipts[dest];
        if (!old) throw conflict(dest);
        // Reuse the verified old bytes only for a pack about to be replaced.
        // An edited backup is never restored as if it still belonged to us.
        if (old !== hash) recovery = Object.create(null);
        before = await inspect(dest, old, recovery);
        if (old === hash) live.set(dest, before);
      }
      if (!live.has(dest)) {
        changes.push({ directory: dest, files, hash, before, recovery, stage: temp(target.packs), backup: temp(target.packs) });
      }
      next[dest] = hash;
    }
    if (creation) changes.push({ ...creation, world: true, stage: temp(path.dirname(target.worlds)), backup: '' });
    for (const change of changes) await stage(change, signal);
    for (const change of changes) {
      signal?.throwIfAborted();
      const { directory: dest, before, staged } = change;
      if (!staged) throw conflict(dest);
      await checkEntry(path.dirname(dest), true);
      if (before) {
        await transfer(dest, change.backup, before, () => { change.moved = true; });
        await inspect(change.backup, before);
      }
      signal?.throwIfAborted();
      if (change.world) beginCommit?.();
      await transfer(change.stage, dest, staged, () => { change.installed = true; });
      live.set(dest, staged);
    }

    async function verify() {
      signal?.throwIfAborted();
      await directory(target.packs, root);
      await verifyFile(lock, token);
      for (const change of changes) if (change.before) await inspect(change.backup, change.before);
      for (const pack of packs) await inspect(pack.directory, live.get(pack.directory)!);
      await directory(worldPath, existingWorld ?? live.get(worldPath)?.folders.get(''));
      if (await planWorld(target, world, owner, packs)) throw failure('runtime.worldConflict');
      signal?.throwIfAborted();
    }
    await verify();
    let checked = false;
    await commit(Object.freeze(next), {
      beforeSave: verify,
      async afterSave() { await verify(); checked = true; },
    });
    // Direct low-level consumers without a managed receipt store still have
    // their published targets checked again before success can be reported.
    if (!checked) await verify();
    committed = true;
  } finally {
    for (const c of [...changes].reverse()) {
      try {
        if (c.world && c.installed) continue; // The game owns a published world.
        if (!committed && c.moved && c.before && c.recovery) {
          try { await inspect(c.backup, c.before); }
          catch {
            warnings.push(c.backup);
            if (filesHash(c.recovery) !== receipts[c.directory]) throw conflict(c.backup);
            const recovered: Change = { directory: c.directory, files: c.recovery,
              stage: temp(target.packs), backup: '' };
            c.backup = recovered.stage;
            await stage(recovered);
            c.before = recovered.staged;
          }
        }
        if (!committed && c.installed) {
          await transfer(c.directory, c.stage, c.staged!, () => { c.installed = false; });
        }
        if (c.moved) {
          if (committed) await discard(c.backup, c.before!);
          else {
            await transfer(c.backup, c.directory, c.before!, () => { c.moved = false; });
            await inspect(c.directory, c.before!);
          }
        }
        if (c.staged && !c.installed) await discard(c.stage, c.staged);
      } catch {
        if (c.moved) warnings.push(c.backup);
        if (c.staged && !c.installed) warnings.push(c.stage);
        if (c.installed && !committed) warnings.push(c.directory);
      }
    }
    try {
      await verifyFile(lock, token);
      await unlink(lock);
    } catch { warnings.push(lock); }
    if (!committed && warnings.length) throw failure('runtime.rollback', { path: warnings.join(', ') });
  }
  return { warnings, packs: packs.map(p => ({
    role: p.role, name: p.name, uuid: p.uuid, version: p.version.join('.'), hash: p.hash,
    changed: changes.some(c => c.directory === p.directory),
  })) };
}
