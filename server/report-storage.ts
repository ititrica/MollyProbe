import { compactReport } from '../shared/report-summary';

/** Compact historical records without rerunning scoring or changing ranking receipts.
 * Call after a database backup and before starting task execution. */
export async function compactStoredReports(db: D1Database) {
  const {results} = await db.prepare("SELECT id,data FROM runs WHERE json_extract(data,'$.reportStorageVersion') IS NULL").all<{id:string;data:string}>();
  for (const row of results) {
    const compact = compactReport(JSON.parse(row.data));
    await db.prepare('UPDATE runs SET data=? WHERE id=? AND data=?')
      .bind(JSON.stringify(compact),row.id,row.data).run();
  }
  return results.length;
}
