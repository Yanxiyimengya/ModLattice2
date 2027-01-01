import { constants, copyFile, link, mkdir, readdir, rename, rmdir, unlink } from 'node:fs/promises';
import { dirname, join, parse, resolve } from 'node:path';
import { object, parseRecord } from '../../kernel/json';
import { digestPattern, folded, limits, projectPath, roots, validId, validatePaths } from '../../kernel/paths';
import { ProjectError, type FileDelta, type ProjectStorage } from '../../kernel/types';
import { code, entry, exclusive, exists, fileHash, identity, makeFolder, readBytes } from './files';
import { digest, nodeHost } from './host';

const transaction = '.modlattice-transaction';
const reserved = new Set<string>(['modlattice.json', transaction, ...roots]);
const journalLimit = 96 * 1024 * 1024;
const limit = (path: string) => path.startsWith('sources/') ? limits.source : limits.json;
const failure = (path?: string) => new ProjectError('conflict', path);
const hash = (data: Uint8Array | null) => data === null ? null : digest(data);
const oldName = (i: number) => i + '.old';
const newName = (i: number) => i + '.new';

interface Action {
  path: string;
  before: string | null;
  after: string | null;
}

interface Lock {
  folder: string;
  identity: string;
}

// Wait for outstanding I/O even after an error. No worker can create a
// staging file after the caller has already attempted cleanup.
async function parallel<T>(values: readonly T[], fn: (value: T, index: number) => Promise<void>, concurrency=8) {
  const entries = values.entries();
  let error: unknown;
  async function worker() {
    for (const [index, value] of entries) {
      if (error) return;
      try { await fn(value, index); }
      catch (reason) { error ??= reason; return; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, worker));
  if (error) throw error;
}

function validHash(value: unknown): value is string | null {
  return value === null || typeof value === 'string' && digestPattern.test(value);
}

async function publishNew(staged: string, target: string) {
  try {
    await link(staged, target).catch(error => {
      if (!['ENOSYS', 'ENOTSUP', 'EPERM', 'EOPNOTSUPP'].includes(error.code)) throw error;
      return copyFile(staged, target, constants.COPYFILE_EXCL);
    });
  } catch (error) {
    if (code(error) === 'EEXIST') throw failure(target);
    throw error;
  }
  await unlink(staged);
}

export class NodeStorage implements ProjectStorage {
  readonly #root: string;
  readonly #folder: string;
  #identity?: string;

  constructor(root: string) {
    this.#root = resolve(root);
    if (parse(this.#root).root === this.#root) throw new ProjectError('unsafe-root');
    this.#folder = join(this.#root, transaction);
  }

  async #checkRoot() {
    const current = identity(await entry(this.#root, true));
    this.#identity ??= current;
    if (current !== this.#identity) throw new ProjectError('root-replaced');
    return current;
  }

  async #checkLock(lock: Lock) {
    await this.#checkRoot();
    if (identity(await entry(lock.folder, true)) !== lock.identity) throw new ProjectError('lock-replaced');
  }

  async #file(path: string, create = false, created?: Set<string>) {
    projectPath(path);
    const parts = path.split('/');
    let folder = this.#root;
    for (const part of parts.slice(0, -1)) {
      folder = join(folder, part);
      if (create) {
        if (await makeFolder(folder)) created?.add(folder);
      } else await entry(folder, true);
    }
    return join(folder, parts[parts.length - 1]);
  }

  async #paths(lock?: Lock) {
    if (lock) await this.#checkLock(lock);
    else await this.#checkRoot();
    const files: string[] = [];
    let folders = 0;
    const scan = async (prefix: string) => {
      const folder = join(this.#root, prefix);
      if (prefix) await entry(folder, true);
      for (const row of await readdir(folder, { withFileTypes: true })) {
        if (!prefix) {
          if (!reserved.has(folded(row.name))) continue;
          if (!reserved.has(row.name)) throw new ProjectError('path-collision', row.name);
          if (row.name === transaction) {
            if (!lock) throw new ProjectError('transaction-pending');
            continue;
          }
        }
        const path = prefix + row.name;
        if (row.isSymbolicLink()) throw new ProjectError('unsafe-entry', path);
        if (row.isDirectory()) {
          if (++folders > limits.files || !(prefix === '' && row.name !== 'modlattice.json'
            || prefix === 'extensions/' && validId(row.name))) throw new ProjectError('unmanaged-path', path);
          await scan(path + '/');
        } else {
          if (!row.isFile()) throw new ProjectError('unsafe-entry', path);
          projectPath(path);
          if (files.push(path) > limits.files) throw new ProjectError('file-count');
        }
      }
    };
    await scan('');
    validatePaths(files);
    return files.sort();
  }

  async read(): Promise<ReadonlyMap<string, Uint8Array>> {
    const paths = await this.#paths();
    let total = 0;
    const data: Uint8Array[] = [];
    await parallel(paths, async (path, index) => {
      // #paths has checked each ancestor. readBytes additionally checks the
      // canonical path and file-handle identity before reading each member.
      data[index] = await readBytes(join(this.#root,path), limit(path), size => {
        total += size;
        if (total > limits.total) throw new ProjectError('project-limit');
      });
    });
    return new Map(paths.map((path, index) => [path, data[index]]));
  }

  async #compare(expected: ReadonlyMap<string, string>, lock?: Lock) {
    const paths = await this.#paths(lock);
    if (paths.length !== expected.size || paths.some(path => !expected.has(path))) throw failure();
    await parallel(paths, async path => {
      if (await fileHash(join(this.#root,path), limit(path)) !== expected.get(path)) throw failure(path);
    },24);
    // A file could have appeared while hashes were being collected.
    const end = await this.#paths(lock);
    if (end.length !== paths.length || end.some((path, i) => paths[i] !== path)) throw failure();
  }

  verify(expected: ReadonlyMap<string, string>) { return this.#compare(expected); }

  async #replace(lock: Lock, action: Action, index: number, reverse: boolean, created?: Set<string>) {
    await this.#checkLock(lock);
    const { path } = action;
    const expected = reverse ? action.after : action.before;
    const next = reverse ? action.before : action.after;
    const file = await this.#file(path, next !== null, created);
    const staged = join(lock.folder, reverse ? oldName(index) : newName(index));
    if (next !== null && await fileHash(staged, limit(path)) !== next) throw new ProjectError('staging-corrupt', path);
    if (await fileHash(file, limit(path)) !== expected) throw failure(path);
    if (next === null) await unlink(file);
    else if (expected === null) await publishNew(staged, file);
    else await rename(staged, file);
  }

  async #cleanup(lock: Lock, actions: readonly Action[]) {
    await this.#checkLock(lock);
    for (const name of await readdir(lock.folder)) {
      if (name === 'journal.json' || name === 'committed' || name === 'recovering') continue;
      const match = /^(0|[1-9][0-9]*)\.(old|new)$/.exec(name);
      if (!match || !actions[Number(match[1])]) throw new ProjectError('unknown-staging-file', name);
      const file = join(lock.folder, name);
      await entry(file, false);
      await unlink(file);
    }
    for (const name of ['recovering', 'committed', 'journal.json']) {
      const file = join(lock.folder, name);
      if (await exists(file)) {
        await entry(file, false);
        await unlink(file);
      }
    }
    await this.#checkLock(lock);
    await rmdir(lock.folder);
  }

  async apply(expected: ReadonlyMap<string, string>, changes: readonly FileDelta[], create: boolean) {
    const actions = changes.map(c => ({ path: c.path, before: hash(c.before), after: hash(c.after) }));
    validatePaths(actions.map(c => c.path));
    const final = new Map(expected);
    for (const action of actions) {
      projectPath(action.path);
      if ((expected.get(action.path) ?? null) !== action.before || action.after === action.before) throw failure(action.path);
      if (action.after) final.set(action.path, action.after);
      else final.delete(action.path);
    }
    const madeRoot = create && await makeFolder(this.#root);
    const root = await this.#checkRoot();
    if (create && (await readdir(this.#root)).length) throw new ProjectError('nonempty-root');
    try { await mkdir(this.#folder, { mode: 0o700 }); }
    catch (err) {
      if (code(err) === 'EEXIST') throw new ProjectError('transaction-pending');
      throw err;
    }
    const lock: Lock = { folder: this.#folder, identity: identity(await entry(this.#folder, true)) };
    const created = new Set<string>();
    let applied = 0;
    try {
      if (create && (await readdir(this.#root)).some(name => name !== transaction)) throw failure();
      const journal = nodeHost.encode(JSON.stringify({ root, pid: process.pid, actions }));
      if (journal.length > journalLimit) throw new ProjectError('journal-limit');
      await exclusive(join(lock.folder, 'journal.json'), journal);
      await parallel(changes, async ({ before, after }, i) => {
        if (before) await exclusive(join(lock.folder, oldName(i)), before);
        if (after) await exclusive(join(lock.folder, newName(i)), after);
      });
      await this.#compare(expected, lock);
      for (const action of actions) {
        await this.#replace(lock, action, applied, false, created);
        ++applied;
      }
      await this.#compare(final, lock);
      await exclusive(join(lock.folder, 'committed'), nodeHost.encode(digest(journal)));
    } catch (cause) {
      const failed: string[] = [];
      for (let i = applied - 1; i >= 0; --i) {
        try { await this.#replace(lock, actions[i], i, true); }
        catch { failed.push(actions[i].path); }
      }
      if (failed.length) throw new ProjectError('rollback-conflict', failed.join(', '), { cause });
      await this.#cleanup(lock, actions);
      for (const folder of [...created].reverse()) {
        await entry(folder, true);
        await rmdir(folder).catch(() => {}); // only newly created, still-empty folders
      }
      if (madeRoot) {
        await this.#checkRoot();
        await rmdir(this.#root).catch(() => {});
      }
      throw cause;
    }
    await this.#cleanup(lock, actions);
  }

  // Recovery is explicit. Merely browsing a project never replays an
  // untrusted journal or takes over a live writer's lock.
  async recover() {
    const root = await this.#checkRoot();
    const lock: Lock = { folder: this.#folder, identity: identity(await entry(this.#folder, true)) };
    const journal = await readBytes(join(lock.folder, 'journal.json'), journalLimit);
    const body = parseRecord(nodeHost.decode(journal));
    if (body.root !== root || typeof body.pid !== 'number' || !Number.isSafeInteger(body.pid) || body.pid <= 0
      || !Array.isArray(body.actions) || body.actions.length > limits.files) throw new ProjectError('invalid-journal');
    try {
      process.kill(body.pid, 0);
      throw new ProjectError('transaction-pending');
    } catch (err) { if (code(err) !== 'ESRCH') throw err; }
    const actions: Action[] = body.actions.map(row => {
      if (!object(row) || typeof row.path !== 'string' || !validHash(row.before) || !validHash(row.after)
        || row.before === row.after) throw new ProjectError('invalid-journal');
      projectPath(row.path);
      return { path: row.path, before: row.before, after: row.after };
    });
    validatePaths(actions.map(row => row.path));
    const claimed = join(lock.folder, 'recovering');
    await exclusive(claimed, nodeHost.encode(String(process.pid)));
    try {
      const marker = join(lock.folder, 'committed');
      const committed = await exists(marker);
      if (committed && nodeHost.decode(await readBytes(marker, 64)) !== digest(journal))
        throw new ProjectError('invalid-journal');
      const rollback: number[] = [];
      for (const [i, action] of actions.entries()) {
        let current: string | null;
        try { current = await fileHash(await this.#file(action.path), limit(action.path)); }
        catch (err) { if (code(err) !== 'ENOENT') throw err; current = null; }
        if (committed ? current === action.after : current === action.before) continue;
        if (committed || current !== action.after) throw new ProjectError('rollback-conflict', action.path);
        if (action.before !== null &&
          await fileHash(join(lock.folder, oldName(i)), limit(action.path)) !== action.before)
          throw new ProjectError('staging-corrupt', action.path);
        rollback.push(i);
      }
      for (const i of rollback.reverse()) await this.#replace(lock, actions[i], i, true);
      await this.#cleanup(lock, actions);
      return committed ? 'committed' : 'rolled-back';
    } catch (err) {
      await this.#checkLock(lock);
      if (await exists(claimed)) {
        await entry(claimed, false);
        await unlink(claimed);
      }
      throw err;
    }
  }
}

export function recoverProject(root: string) { return new NodeStorage(root).recover(); }
