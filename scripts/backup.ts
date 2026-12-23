// Consistent online backup of the CRM database and uploaded documents (safe while the server is running).
// Usage: node scripts/backup.ts [destination-dir] [keep]   (defaults: $CRM_DATA_DIR/backups, keep 30)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = process.env.CRM_DATA_DIR || path.resolve(import.meta.dirname, '..', 'data');
const dbPath = process.env.CRM_DB_PATH || path.join(dataDir, 'crm.db');
const dest = path.resolve(process.argv[2] || path.join(dataDir, 'backups'));
const keep = Math.max(1, Number(process.argv[3]) || 30);

if (!fs.existsSync(dbPath)) { console.error(`No database at ${dbPath}`); process.exit(1); }
fs.mkdirSync(dest, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
const out = path.join(dest, `crm-${stamp}.db`);
if (fs.existsSync(out)) fs.rmSync(out);

const db = new DatabaseSync(dbPath, { readOnly: true });
db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
db.close();
const check = new DatabaseSync(out, { readOnly: true });
const ok = (check.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
check.close();
if (ok !== 'ok') { console.error(`Backup failed integrity check: ${ok}`); process.exit(1); }

// The key file is needed to read encrypted portal logins (unless CRM_ENCRYPTION_KEY is set and kept elsewhere).
const keyFile = path.join(dataDir, 'secret.key');
if (fs.existsSync(keyFile) && !fs.existsSync(path.join(dest, 'secret.key'))) fs.copyFileSync(keyFile, path.join(dest, 'secret.key'));

// Uploaded client documents: files are write-once with random names, so an incremental mirror is enough.
const docsDir = path.join(dataDir, 'documents');
let copied = 0;
if (fs.existsSync(docsDir)) {
  for (const rel of fs.readdirSync(docsDir, { recursive: true }) as string[]) {
    const src = path.join(docsDir, rel), dst = path.join(dest, 'documents', rel);
    if (fs.statSync(src).isDirectory() || fs.existsSync(dst)) continue;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    copied++;
  }
}

const old = fs.readdirSync(dest).filter((f) => /^crm-\d{8}-\d{4}\.db$/.test(f)).sort().reverse().slice(keep);
for (const f of old) fs.rmSync(path.join(dest, f));
console.log(`Backup written: ${out} (${(fs.statSync(out).size / 1024).toFixed(0)} KB); ${copied} new document file(s) copied; ${old.length} old backup(s) removed`);
