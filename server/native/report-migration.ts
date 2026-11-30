import { backup } from 'node:sqlite';
import { mkdir, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import type { LocalDatabase } from './database';
import { compactStoredReports } from '../report-storage';

export async function migrateReportStorage(db: LocalDatabase, backupDirectory: string) {
  const count = db.sqlite.prepare("SELECT COUNT(*) AS n FROM runs WHERE json_extract(data,'$.reportStorageVersion') IS NULL").get()!.n;
  if (!count) return {converted: 0};
  await mkdir(backupDirectory, {recursive: true, mode: 0o700});
  const path = join(backupDirectory, `before-report-summary-${Date.now()}.sqlite`);
  await backup(db.sqlite, path);
  await chmod(path, 0o600);
  const converted = await compactStoredReports(db.binding);
  return {converted, backup: path};
}
