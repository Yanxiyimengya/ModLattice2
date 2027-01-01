import { failure } from './i18n';
import { unlink } from 'node:fs/promises';
import { digest, missing, readBytes, writeDisk } from './files';
import { projectionWrite } from './hosts/application/writes';

const limit = 16 * 1024 * 1024;
export const conflict = () => failure('errors.conflict');
export const optional = (file: string) => readBytes(file, limit).catch(error => {
  if (!missing(error)) throw error;
  return null;
});
export type Change = import('./application/projection').Change<Buffer>;
export async function replace({ file, hash, data }: Change) {
  if (data) {
    if ((await writeDisk(file, data, hash)).status === 'changed') throw conflict();
  } else {
    const project = projectionWrite(file);
    if (project) return project([{file,hash,data}]);
    if (digest(await readBytes(file, limit)) !== hash) throw conflict();
    await unlink(file);
  }
}

// Preflight the entire set. Compensate only our own writes on failure, never
// overwrite a newer outside modification during rollback.
export async function commit(input: readonly Change[], verify?:()=>Promise<void>) {
  const changes = input.map(({file,hash,data})=>({file,hash,data:data && Buffer.from(data)}));
  const project = changes.length ? projectionWrite(changes[0].file) : undefined;
  // Check every destination before reading or writing the first one. A host
  // output and a projected edit cannot take part in the same transaction.
  for (const {file} of changes) {
    if (!!projectionWrite(file)!==!!project) throw failure('errors.outside');
  }
  const before: Change[] = [];
  for (const { file, hash, data } of changes) {
    const previous = await optional(file);
    if ((previous ? digest(previous) : null) !== hash) throw conflict();
    if (!project) before.push({ file, hash: data ? digest(data) : null, data: previous });
  }
  await verify?.();
  if (project) return project(changes);
  let applied = 0;
  try {
    for (const change of changes) { await replace(change); applied++; }
  } catch (error) {
    let failed = false;
    for (const undo of before.slice(0, applied).reverse()) await replace(undo).catch(() => { failed = true; });
    if (failed) throw failure('errors.rollback');
    throw error;
  }
}
