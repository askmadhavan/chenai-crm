// Consistent online backups of the database (VACUUM INTO, safe while the server runs), the encryption key file and an
// incremental mirror of uploaded documents. Used by the nightly scheduler, the System page and scripts/backup.ts.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, DB_PATH } from '../db.ts';

export const BACKUP_DIR = path.resolve(process.env.CRM_BACKUP_DIR || path.join(DATA_DIR, 'backups'));
export const BACKUP_KEEP = Math.max(1, Number(process.env.CRM_BACKUP_KEEP) || 30);
const NAME = /^crm-\d{8}-\d{4}\.db$/;

export function runBackup(dest = BACKUP_DIR, keep = BACKUP_KEEP) {
  if (!fs.existsSync(DB_PATH)) throw new Error(`No database at ${DB_PATH}`);
  fs.mkdirSync(dest, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
  const out = path.join(dest, `crm-${stamp}.db`);
  if (fs.existsSync(out)) fs.rmSync(out);
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try { db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`); } finally { db.close(); }
  const check = new DatabaseSync(out, { readOnly: true });
  const ok = (check.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
  check.close();
  if (ok !== 'ok') { fs.rmSync(out, { force: true }); throw new Error(`Backup failed integrity check: ${ok}`); }

  // The key is needed to read encrypted portal logins (unless CRM_ENCRYPTION_KEY is set and stored elsewhere).
  const keyFile = path.join(DATA_DIR, 'secret.key');
  if (fs.existsSync(keyFile) && !fs.existsSync(path.join(dest, 'secret.key'))) fs.copyFileSync(keyFile, path.join(dest, 'secret.key'));

  // Documents are write-once with random names, so an incremental mirror is enough.
  const docsDir = path.join(DATA_DIR, 'documents');
  let copied = 0;
  if (fs.existsSync(docsDir) && path.resolve(dest) !== path.resolve(docsDir)) {
    for (const rel of fs.readdirSync(docsDir, { recursive: true }) as string[]) {
      const src = path.join(docsDir, rel), dst = path.join(dest, 'documents', rel);
      if (fs.statSync(src).isDirectory() || fs.existsSync(dst)) continue;
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      copied++;
    }
  }
  const old = fs.readdirSync(dest).filter((f) => NAME.test(f)).sort().reverse().slice(keep);
  for (const f of old) fs.rmSync(path.join(dest, f));
  return { file: path.basename(out), path: out, bytes: fs.statSync(out).size, documents_copied: copied, removed: old.length };
}

export function listBackups(dest = BACKUP_DIR) {
  if (!fs.existsSync(dest)) return [];
  return fs.readdirSync(dest).filter((f) => NAME.test(f)).sort().reverse()
    .map((f) => { const st = fs.statSync(path.join(dest, f)); return { file: f, bytes: st.size, at: st.mtime.toISOString() }; });
}

/** Absolute path of a backup by name, or null (prevents path traversal). */
export function backupPath(name: string) {
  if (!NAME.test(name)) return null;
  const p = path.join(BACKUP_DIR, name);
  return fs.existsSync(p) ? p : null;
}
