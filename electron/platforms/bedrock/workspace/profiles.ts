import { artwork } from './artwork';
import { readShared, type BuildProfile, type ProjectSnapshot } from '../../../kernel';
import { algorithms, maxAssetBytes, maxScale, minScale, pngSize, textureOutput } from '../../../texture';
import { checkPng, ensure, isObject, isUuid } from '../schema';
import { texture } from './images';
import type { Index } from './codec';

import { LocatedError } from '../../../diagnostics/issue';
import { failure, msg, type Message } from '../../../i18n';
import { packageOutputs } from '../compatibility/report';
import { release } from '../compatibility/target';
import { unspecifiedVersion } from '../projectTypes';

class InvalidProfile extends LocatedError {
  readonly path: string;
  constructor(profile: BuildProfile, readonly code: string, field: string[], reason: Message) {
    const path = 'profiles/' + profile.id + '.json';
    super(msg('errors.file', { path, reason }), { code, path, field });
    this.path = path;
  }
}

function outputChoice(profile: BuildProfile) {
  const choice = profile.options.output === undefined ? 'auto' : profile.options.output;
  return packageOutputs.find(output => output === choice);
}

export function profileOutput(profile: BuildProfile) {
  const output = outputChoice(profile);
  if (!output) throw new InvalidProfile(profile, 'bedrock.profileOutput', ['options','output'], msg('compatibility.profileOutput'));
  return output;
}

// A profile can be opened and repaired even when it cannot produce an artifact.
// Only a legacy pack with no target can use an explicit version for one export.
function versionAvailable(profile: BuildProfile, target?: string) {
  return !!release(profile.version) ||
    profile.version === unspecifiedVersion && typeof target === 'string' && !!release(target);
}

export function canBuild(profile: BuildProfile) {
  return profile.platform === 'bedrock' && profile.loader === undefined && versionAvailable(profile) && !!outputChoice(profile);
}

export function requireProfile(profile: BuildProfile, target?: string) {
  ensure(profile.platform === 'bedrock', 'profile', profile.id);
  if (profile.loader !== undefined)
    throw new InvalidProfile(profile, 'bedrock.profileLoader', ['loader'], msg('compatibility.profileLoader'));
  if (!versionAvailable(profile, target))
    throw new InvalidProfile(profile, 'bedrock.profileVersion', ['version'], msg('compatibility.profileVersion'));
  profileOutput(profile);
  if (target !== undefined && (typeof target !== 'string' || !release(target))) throw failure('errors.targetUnsupported');
}

// Rules belong to an output profile, never to the imported resource or the
// writable native mount. Resolve the source explicitly, avoiding a second
// interpolation of an already scaled variant.
export function textureOutputs(snapshot: ProjectSnapshot, index: Index, profile: BuildProfile) {
  const overrides = new Map<string, () => Uint8Array>();
  const rules = profile.options.textures;
  if (rules === undefined) return overrides;
  ensure(isObject(rules), 'profileTextures', profile.id);
  for (const [id, rule] of Object.entries(rules)) {
    const path = 'profiles/' + profile.id + '.json#/options/textures/' + id;
    ensure(isUuid(id), 'textureId', path);
    const row = index.owners.get(id);
    ensure(row && row.owner === id && snapshot.assets.has(id) && row.record.kind === 'texture' &&
      row.file.codec === 'source' && /\.png$/i.test(row.file.path), 'textureId', path);
    ensure(isObject(rule) && Object.keys(rule).every(k => k === 'scale' || k === 'algorithm'), 'textureRule', path);
    const scale = rule.scale;
    ensure(typeof scale === 'number' && Number.isFinite(scale) && scale >= minScale && scale <= maxScale,
      'textureScale', path);
    const method = rule.algorithm === undefined ? readShared(row.record, 'texture', 'algorithm') ?? 'nearest' : rule.algorithm;
    const algorithm = algorithms.find(v => v === method);
    ensure(algorithm, 'textureAlgorithm', path);
    const sourceId = row.file.asset;
    const original = snapshot.assets.get(sourceId);
    const bytes = original?.source && snapshot.sources.get(original.source);
    ensure(bytes && bytes.byteLength <= maxAssetBytes && (sourceId === id ||
      index.owners.get(sourceId) === row && artwork(row, snapshot)?.id === sourceId ||
      original?.kind === 'original' && row.record.references.some(ref =>
        ref.role === 'original' && ref.target === sourceId)), 'textureSource', path);
    textureOutput(pngSize(bytes), scale, algorithm);
    overrides.set(row.path, () => {
      if (scale === 1) checkPng(bytes, path);
      return texture(bytes, { ...row.record, import: { scale, algorithm } }, row.path);
    });
  }
  return overrides;
}
