import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFile, readdir } from 'node:fs/promises';
import { LocalDatabase, migrateLocal } from '../server/native/database';

let db: LocalDatabase;
const migration = '0006_history_retention_150.sql';
beforeEach(async () => {
  db = new LocalDatabase(':memory:');
  db.sqlite.exec('CREATE TABLE d1_migrations(name TEXT PRIMARY KEY)');
  for (const name of (await readdir('drizzle')).filter(name => name.endsWith('.sql') && name < migration).sort()) {
    db.sqlite.exec(await readFile('drizzle/' + name, 'utf8'));
    db.sqlite.prepare('INSERT INTO d1_migrations VALUES(?)').run(name);
  }
});
afterEach(() => db.close());
const count = () => db.sqlite.prepare('SELECT COUNT(*) n FROM runs').get()!.n;
const has = (id: number) => !!db.sqlite.prepare('SELECT id FROM runs WHERE id=?').get(String(id));
function insert(id: number, status = 'completed', locked = false, timestamp = id) {
  const stamp = new Date(Date.UTC(2060, 0, 1, 0, 0, timestamp)).toISOString();
  db.sqlite.prepare(`INSERT INTO runs(id,owner_id,provider_name,model,protocol,suite,suite_version,status,data,created_at,updated_at,queue_mode,lock_token)
    VALUES(?,'fixture','fixture','fixture','auto','quick','fixture',?,'{}',?,?,'quick',?)`)
    .run(String(id), status, stamp, stamp, locked ? 'fixture-lock' : null);
}

describe('150-report retention migration', () => {
  it('trims existing history while preserving active work and ranking receipts', async () => {
    insert(0, 'running'); insert(1, 'ready'); insert(2, 'completed', true);
    for (let i = 3; i < 210; i++) insert(i);
    db.sqlite.prepare(`INSERT INTO ranking_receipts(run_id,site_url,reviewed_at,day,week,month,outcome,requests,successful,admitted)
      VALUES('3','https://fixture.example','2060-01-01','2060-01-01','2060-01-01','2060-01','match',3,3,1)`).run();
    const receipts = db.sqlite.prepare('SELECT * FROM ranking_receipts').all();
    await migrateLocal(db, 'drizzle');
    expect(count()).toBe(150);
    expect([has(0), has(1), has(2), has(62), has(63), has(209)]).toEqual([true, true, true, false, true, true]);
    expect(db.sqlite.prepare('SELECT * FROM ranking_receipts').all()).toEqual(receipts);
    insert(210);
    expect(count()).toBe(150); expect(has(63)).toBe(false); expect(has(0)).toBe(true);
    await migrateLocal(db, 'drizzle');
    expect(count()).toBe(150);
  });

  it('drains excess active work without evicting it or admitting new work at capacity', async () => {
    for (let i = 0; i < 151; i++) insert(i, i % 2 ? 'ready' : 'running', i === 0);
    await migrateLocal(db, 'drizzle');
    expect(count()).toBe(151);
    expect(() => insert(151, 'ready')).toThrow('MollyProbe queue full');
    db.sqlite.exec("UPDATE runs SET status='completed' WHERE id='0'");
    expect(count()).toBe(151); // The finishing task still holds its write lock.
    db.sqlite.exec("UPDATE runs SET lock_token=NULL WHERE id='0'");
    expect(count()).toBe(150); expect(has(0)).toBe(false);
    expect(() => insert(151, 'ready')).toThrow('MollyProbe queue full');
    db.sqlite.exec("UPDATE runs SET status='cancelled' WHERE id='1'");
    insert(151, 'ready');
    expect(count()).toBe(150); expect(has(1)).toBe(false); expect(has(151)).toBe(true);
  });

  it('enforces retention on new installs with deterministic ordering for equal timestamps', async () => {
    await migrateLocal(db, 'drizzle');
    for (let i = 0; i < 152; i++) insert(i, 'completed', false, 0);
    expect(count()).toBe(150);
    expect([has(0), has(1), has(2), has(151)]).toEqual([false, false, true, true]);
  });
});
