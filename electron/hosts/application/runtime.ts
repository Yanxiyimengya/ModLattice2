import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { digest, missing, readBytes, writeDisk } from '../../files';
import { failure } from '../../i18n';
import { sourceRoot, verifyView } from './writes';
import type { DeploymentChecks, RuntimeAdapter } from '../../runtime/adapter';
import type { TargetId } from '../../runtime/protocol';
import { dictionary, targetId, type RuntimeData, type RuntimeHost, type RuntimeStore } from '../../runtime/store';

export function nodeRuntime(directory: string): RuntimeHost<AbortSignal> {
  return {
    uuid: randomUUID, controller: () => new AbortController(),
    verifyView: async path => verifyView(path),
    open: (project, adapters) => loadStore(directory, sourceRoot(project), adapters),
  };
}

const limit = 4 * 1024 * 1024;
async function loadStore(directory: string, project: string, adapters: Iterable<RuntimeAdapter<AbortSignal>>): Promise<RuntimeStore> {
  const hash = digest(Buffer.from(process.platform === 'win32' ? project.toLowerCase() : project));
  const file = path.join(directory, 'runtime-' + hash + '.json');
  const raw = await readBytes(file, limit).catch(e => { if (!missing(e)) throw e; });
  let data: RuntimeData = { version: 1, owner: randomUUID(), versions: {}, profiles: {}, deployments: {} };
  if (raw) {
    const parsed = JSON.parse(raw.toString('utf8'));
    if (parsed?.version !== 1 || typeof parsed.owner !== 'string' || !dictionary(parsed.profiles) ||
        !dictionary(parsed.versions) || !dictionary(parsed.deployments) || (parsed.selected !== undefined &&
        (typeof parsed.selected !== 'string' || !Object.hasOwn(parsed.profiles, parsed.selected)))) {
      throw failure('errors.settingsChanged');
    }
    data = parsed;
  } else {
    // Import in memory. Inspection never alters the old file or a project.
    for (const adapter of adapters) {
      const old = await adapter.migrate?.(directory, hash);
      if (!old) continue;
      data.owner = old.owner;
      if (old.selected) data.selected = targetId(adapter.id, old.selected);
      for (const [k, v] of Object.entries(old.profiles)) data.profiles[targetId(adapter.id, k)] = v;
      for (const [k, v] of Object.entries(old.deployments)) data.deployments[targetId(adapter.id, k)] = v;
    }
  }
  function encode(next: RuntimeData) {
    const bytes = Buffer.from(JSON.stringify(next));
    if (bytes.length > limit) throw failure('errors.fileLimit', { limit: limit / 1024 / 1024 });
    return bytes;
  }
  const persist = (bytes: Buffer) => writeDisk(file, bytes, raw ? digest(raw) : null);
  async function save() {
    if ((await persist(encode(data))).status !== 'saved') throw failure('errors.settingsChanged');
  }
  async function saveDeployment(target: TargetId, version: string, scope: TargetId,
      receipt: unknown, checks: DeploymentChecks) {
    const next = { ...data, versions: { ...data.versions, [target]: version },
      deployments: { ...data.deployments, [scope]: receipt } };
    // A legacy configuration may only exist in memory. Keep its old effective
    // settings if a newly created receipt must be undone.
    const previous = raw ?? encode(data);
    const bytes = encode(next);
    const written = digest(bytes);
    async function restore() {
      const restored = await writeDisk(file, previous, written);
      if (restored.status !== 'saved') throw failure('errors.settingsChanged');
    }
    await checks.beforeSave();
    const result = await persist(bytes).catch(async error => {
      // A filesystem error can surface after the rename took effect. Only undo
      // bytes matching this exact receipt, with a second CAS at replacement.
      const current = await readBytes(file, limit).catch(e => { if (!missing(e)) throw e; });
      if (current && digest(current) === written) await restore();
      throw error;
    });
    if (result.status !== 'saved') throw failure('errors.settingsChanged');
    try {
      await checks.afterSave();
      if (digest(await readBytes(file, limit)) !== written) throw failure('errors.settingsChanged');
    } catch (error) {
      // Never overwrite a third-party update made while the packs were checked.
      await restore();
      throw error;
    }
    Object.assign(data, next);
  }
  return { data, save, saveDeployment };
}
