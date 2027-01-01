import { digest } from '../../../hosts/node';
import { readShared, type ProjectEdit, type ProjectSnapshot, type ResourceRecord } from '../../../kernel';
import { checkPng } from '../schema';
import { requireSource as ensure } from './conflict';
import type { Document, Row } from './schema';

// A user painting on a resampled image edits the result, never its input.
// There is only one live result slot per texture. Its ID must be identical
// during review, commit and a later replay, independent of the PNG contents.
export const artworkRole = 'bedrock/authoredTexture';
function resultId(owner: string) {
  const hex = digest(Buffer.from(artworkRole + '/' + owner));
  return [hex.slice(0, 8), hex.slice(8, 12), '8' + hex.slice(13, 16),
    'a' + hex.slice(17, 20), hex.slice(20, 32)].join('-');
}
const pathFor = (id: string) => 'sources/' + id + '.png';
const original = (record: ResourceRecord) => record.references.some(edge => edge.role === 'original');
function parameters(record: ResourceRecord) {
  return { scale: readShared(record, 'texture', 'scale') ?? 1,
    algorithm: readShared(record, 'texture', 'algorithm') ?? 'nearest' };
}

// The child is an internal source, not another pack member. The link and
// output recipe are required together. A plug-in edge conveys no ownership.
export function artwork(row: Row, base: ProjectSnapshot) {
  const { record, file, path } = row;
  const managed = file.links?.some(link => link.id === row.owner && link.role === artworkRole);
  if (!managed) return;
  const edge = record.references.find(ref => ref.role === artworkRole);
  const id = resultId(row.owner);
  const asset = base.assets.get(id);
  const sourceHash = record.source && base.hashes.get(record.source);
  ensure(file.codec === 'source' && record.kind === 'texture' && !original(record) && sourceHash &&
    edge?.target === id && file.asset === id && asset?.kind === 'original' && asset.source === pathFor(id),
    'artworkSource', path);
  const { scale, algorithm } = parameters(record);
  ensure(asset.import?.scale === scale && asset.import.algorithm === algorithm &&
    asset.import.sourceHash === sourceHash, 'artworkConflict', path);
  return asset;
}

export function preserveTexture(doc: Document, previous: Row, base: ProjectSnapshot, visible: Uint8Array | undefined,
  edits: ProjectEdit[], retained: Set<string>) {
  const prior = previous.record;
  const { record, path, content } = doc;
  if (previous.file.codec !== 'source' || prior.kind !== 'texture' || !prior.source || original(prior)) return;
  const child = artwork(previous, base);
  const settings = parameters(prior);
  if (!child && settings.scale === 1) {
    if (record.kind === 'texture' && !original(record)) record.import = { ...prior.import };
    return;
  }
  ensure(visible && record.kind === 'texture' && !original(record) && /\.png$/i.test(path),
    'artworkConflict', path);
  record.source = prior.source;
  record.import = { ...prior.import };
  const changed = visible !== content && Buffer.compare(visible, content) !== 0;
  if (!child && !changed) return record.id;
  const id = child?.id ?? resultId(record.id);
  if (!child) {
    ensure(!base.assets.has(id) && !base.content.has(id) &&
      !prior.references.some(edge => edge.role === artworkRole), 'artworkOwner', path);
    const source = base.hashes.get(prior.source);
    ensure(source, 'artworkSource', path);
    const result: ResourceRecord = {
      id, kind: 'original', name: prior.name, source: pathFor(id), properties: {}, references: [],
      import: { ...settings, sourceHash: source }
    };
    edits.push({ path: 'assets/' + id + '.json', value: result });
  }
  if (changed) {
    checkPng(content, path);
    edits.push({ path: pathFor(id), bytes: content });
  }
  retained.add(id);
  record.references.push({ role: artworkRole, target: id });
  return id;
}
