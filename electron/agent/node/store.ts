import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { check, fail } from './data';
import type { Store, Entry } from '../core/store';
export * from '../core/store';

export const taskSchema='CREATE TABLE ml_task (id TEXT PRIMARY KEY, version INTEGER NOT NULL, sealed BLOB NOT NULL) STRICT';

// The host chooses a fixed database location and supplies the OS-protected key.
// No renderer, MCP or model input selects paths, keys or SQL.
export class EncryptedStore implements Store {
  readonly #key: Buffer;
  constructor(
    private readonly db: DatabaseSync,
    key: Uint8Array
  ) {
    check(key.length === 32, 'denied');
    this.#key = Buffer.from(key);
    db.exec('PRAGMA trusted_schema=OFF');
    if (!db.isTransaction) db.exec('PRAGMA synchronous=FULL');
    else check(Number(db.prepare('PRAGMA synchronous').get()?.synchronous)>=2,'denied');
    db.exec(taskSchema.replace('TABLE ','TABLE IF NOT EXISTS '));
  }
  #closed = false;
  *ids() {
    check(!this.#closed, 'denied');
    for (const row of this.db.prepare('SELECT id FROM ml_task ORDER BY rowid DESC').iterate()) yield String(row.id);
  }
  remove(id: string, expectedVersion: number) {
    check(!this.#closed, 'denied');
    const r = this.db.prepare('DELETE FROM ml_task WHERE id=? AND version=?').run(id, expectedVersion);
    check(r.changes === 1, 'concurrent');
  }
  dispose() {
    this.#closed = true;
    this.#key.fill(0);
  }
  read(id: string) {
    check(!this.#closed, 'denied');
    const row = this.db.prepare('SELECT version,sealed FROM ml_task WHERE id=?').get(id);
    if (!row) return;
    try {
      const version = Number(row.version);
      const sealed = Buffer.from(row.sealed as Uint8Array);
      const decipher = createDecipheriv('aes-256-gcm', this.#key, sealed.subarray(0, 12));
      decipher.setAAD(Buffer.from('mlh1/' + id + '/' + version));
      decipher.setAuthTag(sealed.subarray(12, 28));
      const payload = Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8');
      return { version, payload };
    } catch {
      return fail('corrupt');
    }
  }
  save(id: string, version: number, payload: string) {
    check(!this.#closed, 'denied');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv);
    cipher.setAAD(Buffer.from('mlh1/' + id + '/' + (version + 1)));
    const out = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
    const sealed = Buffer.concat([iv, cipher.getAuthTag(), out]);
    const update =
      version === 0
        ? this.db.prepare('INSERT OR IGNORE INTO ml_task(id,version,sealed) VALUES(?,1,?)').run(id, sealed)
        : this.db
            .prepare('UPDATE ml_task SET version=version+1,sealed=? WHERE id=? AND version=?')
            .run(sealed, id, version);
    check(update.changes === 1, 'concurrent');
  }
}
