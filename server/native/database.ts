import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/** Keep the existing parameterized queries and atomic D1 batches on SQLite. */
export class LocalDatabase {
  readonly sqlite: DatabaseSync;
  readonly binding: D1Database;
  constructor(file: string) {
    this.sqlite = new DatabaseSync(file);
    this.sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
    this.binding = this as unknown as D1Database;
  }
  prepare(sql:string) { return new LocalStatement(this,sql); }
  async batch(statements:LocalStatement[]) {
    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results=statements.map(statement=>statement.execute());
      this.sqlite.exec('COMMIT');
      return results;
    } catch(error) { this.sqlite.exec('ROLLBACK'); throw error; }
  }
  async exec(sql:string) { this.sqlite.exec(sql); return {count:1,duration:0}; }
  close() { this.sqlite.close(); }
}
class LocalStatement {
  constructor(private readonly db:LocalDatabase,private readonly sql:string,private readonly values:SQLInputValue[]=[]) {}
  bind(...values:SQLInputValue[]) { return new LocalStatement(this.db,this.sql,values); }
  execute() {
    const statement=this.db.sqlite.prepare(this.sql),start=performance.now();
    const results=statement.columns().length?statement.all(...this.values):(statement.run(...this.values),[]);
    const meta=this.db.sqlite.prepare('SELECT changes() AS changes,last_insert_rowid() AS last_row_id').get()!;
    return {success:true,results,meta:{...meta,duration:performance.now()-start}};
  }
  async all() { return this.execute(); }
  async run() { return this.execute(); }
  async first(column?:string) {
    const row=this.db.sqlite.prepare(this.sql).get(...this.values);
    return row?(column?row[column]??null:row):null;
  }
}
export async function migrateLocal(db:LocalDatabase,directory:string) {
  db.sqlite.exec('CREATE TABLE IF NOT EXISTS d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT UNIQUE NOT NULL,applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)');
  const applied=new Set(db.sqlite.prepare('SELECT name FROM d1_migrations').all().map(row=>row.name));
  for(const name of (await readdir(directory)).filter(name=>/^\d+.*\.sql$/.test(name)).sort()) {
    if(applied.has(name))continue;
    const sql=await readFile(join(directory,name),'utf8');
    db.sqlite.exec('BEGIN IMMEDIATE');
    try { db.sqlite.exec(sql);db.sqlite.prepare('INSERT INTO d1_migrations(name) VALUES(?)').run(name);db.sqlite.exec('COMMIT'); }
    catch(error) {db.sqlite.exec('ROLLBACK');throw error;}
  }
  db.sqlite.exec('CREATE TABLE IF NOT EXISTS runtime_kv(id TEXT PRIMARY KEY,value TEXT NOT NULL)');
}
