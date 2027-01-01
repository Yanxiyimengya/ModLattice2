import { strictJson } from './bedrock';
import { ensure, inventory, isObject, ownershipPath, textOf, translationPath } from './schema';

export type Files = ReadonlyMap<string, Uint8Array>;

export function sameFiles(expected: Files, actual: Files) {
  ensure(expected.size === actual.size, 'inventory');
  for (const [path, bytes] of expected) {
    const copy = actual.get(path);
    ensure(copy && Buffer.compare(bytes, copy) === 0, 'bytes', path);
  }
}

export function ownership(bytes: Uint8Array) {
  ensure(bytes.length <= 4 * 1024 * 1024, 'size');
  const doc: unknown = strictJson(textOf(bytes));
  ensure(isObject(doc) && doc.version === 1 && Array.isArray(doc.bindings), 'bindings');
  const seen = new Set<string>();
  for (const row of doc.bindings) {
    ensure(isObject(row) && typeof row.key === 'string' && typeof row.atlas === 'string' &&
      typeof row.texture === 'string', 'bindings');
    const key = row.atlas + '\0' + row.key;
    ensure(!seen.has(key), 'bindings');
    seen.add(key);
  }
  return doc.bindings;
}

export function checkBudget(files: Files) {
  const check = inventory();
  let translations = 0;
  for (const [path, data] of files) {
    if (path === ownershipPath) { ownership(data); continue; }
    check(path, data.byteLength);
    if (translationPath.test(path)) translations += data.byteLength;
  }
  ensure(translations <= 32 * 1024 * 1024, 'languageSize');
}
