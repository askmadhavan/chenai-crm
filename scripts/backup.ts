// Manual backup of the database, encryption key and uploaded documents (safe while the server is running).
// The server also does this automatically every night; see Administration → System.
// Usage: node scripts/backup.ts [destination-dir] [keep]   (defaults: $CRM_BACKUP_DIR or $CRM_DATA_DIR/backups, keep 30)
import { BACKUP_DIR, BACKUP_KEEP, runBackup } from '../server/services/backup.ts';

try {
  const r = runBackup(process.argv[2] || BACKUP_DIR, Number(process.argv[3]) || BACKUP_KEEP);
  console.log(`Backup written: ${r.path} (${(r.bytes / 1024).toFixed(0)} KB); ${r.documents_copied} new document file(s) copied; ${r.removed} old backup(s) removed`);
} catch (e: any) {
  console.error(e.message);
  process.exit(1);
}
