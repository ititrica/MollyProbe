"""Create a consistent, read-only D1 snapshot for an empty local Docker volume."""
import argparse
import datetime
import json
import os
from pathlib import Path
import sqlite3
from contextlib import closing

parser = argparse.ArgumentParser()
parser.add_argument('--output', required=True, type=Path)
args = parser.parse_args()
os.umask(0o077)
source = Path('.wrangler/state/v3/d1/miniflare-D1DatabaseObject')
files = list(source.glob('*.sqlite'))
if not files:
    raise SystemExit('No local D1 database found.')
if args.output.exists():
    raise SystemExit('Snapshot destination already exists; refusing to overwrite.')
counts = {}
def connect_source(file):
    # WAL-mode databases may need SQLite to create shared-memory bookkeeping.
    # Allow that while enforcing read-only SQL; backup() only reads source pages.
    db = sqlite3.connect(file.resolve().as_uri() + '?mode=rw', uri=True)
    db.execute('PRAGMA query_only=ON')
    return db

for file in files:
    with closing(connect_source(file)) as db:
        if db.execute("SELECT 1 FROM sqlite_master WHERE name='runs'").fetchone():
            active = db.execute("SELECT COUNT(*) FROM runs WHERE queue_mode IS NOT NULL AND status IN ('ready','running')").fetchone()[0]
            if active:
                raise SystemExit('Wait for existing queued/running detections to finish before taking a snapshot.')
            counts[file.name] = dict(db.execute('SELECT status,COUNT(*) FROM runs GROUP BY status'))
target = args.output / 'v3/d1/miniflare-D1DatabaseObject'
target.mkdir(parents=True)
for file in files:
    with closing(connect_source(file)) as db:
        with sqlite3.connect(target / file.name) as destination:
            db.backup(destination)
            if destination.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
                raise SystemExit('Snapshot integrity check failed.')
manifest = {'createdAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'runs': counts}
(args.output / 'snapshot.json').write_text(json.dumps(manifest, indent=2) + '\n')
print(json.dumps({'snapshot': str(args.output), 'runs': counts}))
