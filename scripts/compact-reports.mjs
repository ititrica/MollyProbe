import { build } from 'esbuild';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const file = process.argv[2];
if (!file) throw new Error('Usage: node scripts/compact-reports.mjs /path/to/existing.sqlite [backup-directory]');
await access(resolve(file));
const temporary = await mkdtemp(join(tmpdir(), 'mollyprobe-reports-'));
try {
  const outfile = join(temporary, 'migration.mjs');
  await build({stdin: {contents: `export {LocalDatabase} from './server/native/database'; export {migrateReportStorage} from './server/native/report-migration';`,resolveDir:process.cwd()},outfile,bundle:true,platform:'node',format:'esm'});
  const {LocalDatabase, migrateReportStorage} = await import(pathToFileURL(outfile).href);
  const db = new LocalDatabase(resolve(file));
  try {
    if (db.sqlite.prepare("SELECT COUNT(*) AS n FROM runs WHERE status IN ('ready','running')").get().n) throw new Error('Wait for active detections to finish before compacting reports.');
    console.log(JSON.stringify(await migrateReportStorage(db,resolve(process.argv[3] ?? '.docker/report-backups'))));
  } finally { db.close(); }
} finally { await rm(temporary, {recursive:true,force:true}); }
