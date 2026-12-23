// Per-client documents (file storage), notes / call log, and the unified activity timeline.
import { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { all, DATA_DIR, get, insert, run } from '../db.ts';
import { assertClientVisible, assertPerm, bad, can, notFound, requireAuth, str, oneOf } from '../http.ts';
import { DOCUMENT_CATEGORIES, DOCUMENT_MAX_BYTES, NOTE_KINDS } from '../constants.ts';
import { audit } from '../services/security.ts';
import { kycRecord, syncKycStatus } from '../services/kyc.ts';
import { today } from '../services/periods.ts';

export const clientRecords = Router();
clientRecords.use(requireAuth);

const DOC_DIR = path.join(DATA_DIR, 'documents');
// Office documents, PDFs, images, ITR/GST JSON and archives. Anything a browser would run (HTML, SVG, JS) is refused.
const ALLOWED_EXT = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'heic', 'gif', 'tif', 'tiff', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt',
  'ppt', 'pptx', 'odt', 'ods', 'zip', 'rar', '7z', 'json', 'xml', 'pfx', 'eml', 'msg']);
const INLINE_OK = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif']);
const MIME_BY_EXT: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: DOCUMENT_MAX_BYTES, files: 10 } });

// ---------- documents ----------
clientRecords.get('/:id/documents', (req, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  const rows = all(`SELECT d.id, d.category, d.director_id, d.kyc_doc_type, d.task_id, d.filename, d.mime, d.size, d.note, d.uploaded_at,
      u.name AS uploaded_by_name, t.reference_no, dr.name AS director_name
    FROM documents d LEFT JOIN users u ON u.id = d.uploaded_by LEFT JOIN tasks t ON t.id = d.task_id LEFT JOIN directors dr ON dr.id = d.director_id
    WHERE d.client_id = ? AND d.deleted_at IS NULL ORDER BY d.uploaded_at DESC, d.id DESC`, [id]);
  res.json({ rows, categories: DOCUMENT_CATEGORIES, max_bytes: DOCUMENT_MAX_BYTES });
});

clientRecords.post('/:id/documents', (req, res, next) => {
  upload.array('files', 10)(req, res, (err: any) => {
    if (err?.code === 'LIMIT_FILE_SIZE') return next(bad(`Each file must be ${DOCUMENT_MAX_BYTES / 1024 / 1024} MB or smaller`));
    if (err) return next(bad(err.message));
    next();
  });
}, (req, res) => {
  const id = Number(req.params.id);
  assertPerm(req, 'edit');
  assertClientVisible(req, id);
  const files = (req.files as Express.Multer.File[]) || [];
  if (!files.length) throw bad('Choose at least one file');
  const b = req.body || {};
  const category = oneOf(b.category || 'Other', DOCUMENT_CATEGORIES, 'Category')!;
  const directorId = Number(b.director_id || 0);
  if (directorId && !get('SELECT 1 FROM directors WHERE id = ? AND client_id = ?', [directorId, id])) throw bad('Unknown director');
  const taskId = b.task_id ? Number(b.task_id) : null;
  if (taskId && !get('SELECT 1 FROM tasks WHERE id = ? AND client_id = ?', [taskId, id])) throw bad('The task does not belong to this client');
  const kycDoc = str(b.kyc_doc_type, 80) || null;
  if (kycDoc && !kycRecord(id)?.items.some((i) => i.director_id === directorId && i.doc_type === kycDoc)) throw bad('Unknown KYC document for this client');
  for (const f of files) {
    const name = Buffer.from(f.originalname, 'latin1').toString('utf8'); // multer decodes names as latin1
    if (!ALLOWED_EXT.has(extOf(name))) throw bad(`${name}: this file type is not allowed`);
  }

  fs.mkdirSync(path.join(DOC_DIR, String(id)), { recursive: true });
  const saved: number[] = [];
  for (const f of files) {
    const name = Buffer.from(f.originalname, 'latin1').toString('utf8').replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200);
    const key = `${id}/${crypto.randomBytes(16).toString('hex')}`;
    fs.writeFileSync(path.join(DOC_DIR, key), f.buffer, { mode: 0o600 });
    saved.push(insert('documents', {
      client_id: id, category: kycDoc ? 'KYC' : category, director_id: directorId, kyc_doc_type: kycDoc, task_id: taskId, filename: name,
      mime: MIME_BY_EXT[extOf(name)] || f.mimetype || 'application/octet-stream', size: f.size, storage_key: key,
      sha256: crypto.createHash('sha256').update(f.buffer).digest('hex'), note: str(b.note, 300), uploaded_by: req.user!.id,
    }));
  }
  // A proof uploaded against a pending KYC item marks it received.
  if (kycDoc) {
    const cur = get('SELECT status FROM kyc_documents WHERE client_id = ? AND director_id = ? AND doc_type = ?', [id, directorId, kycDoc]);
    if (!cur || cur.status === 'Pending') {
      run(`INSERT INTO kyc_documents (client_id, director_id, doc_type, status, received_date, updated_by) VALUES (?,?,?,?,?,?)
           ON CONFLICT(client_id, director_id, doc_type) DO UPDATE SET status = excluded.status, received_date = excluded.received_date,
             updated_by = excluded.updated_by, updated_at = datetime('now')`, [id, directorId, kycDoc, 'Received', today(), req.user!.id]);
      syncKycStatus(id);
    }
  }
  audit(req.user!.id, 'document.upload', 'client', id, { ids: saved, files: files.length, category, kyc_doc_type: kycDoc });
  res.status(201).json({ ids: saved });
});

function visibleDoc(req: any) {
  const d = get('SELECT * FROM documents WHERE id = ? AND client_id = ? AND deleted_at IS NULL', [Number(req.params.docId), Number(req.params.id)]);
  if (!d) throw notFound('Document');
  assertClientVisible(req, d.client_id);
  return d;
}

clientRecords.get('/:id/documents/:docId/download', (req, res) => {
  const d = visibleDoc(req);
  const file = path.join(DOC_DIR, d.storage_key);
  if (!path.resolve(file).startsWith(path.resolve(DOC_DIR) + path.sep) || !fs.existsSync(file))
    throw notFound('The stored file (it may have been removed from the server)');
  const inline = req.query.inline === '1' && INLINE_OK.has(extOf(d.filename));
  res.setHeader('Content-Type', inline ? d.mime : 'application/octet-stream');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${d.filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(d.filename)}`);
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('Cache-Control', 'private, no-store');
  audit(req.user!.id, 'document.download', 'document', d.id, { client_id: d.client_id, filename: d.filename }, req.ip);
  fs.createReadStream(file).pipe(res);
});

clientRecords.patch('/:id/documents/:docId', (req, res) => {
  assertPerm(req, 'edit');
  const d = visibleDoc(req);
  const b = req.body || {};
  run('UPDATE documents SET category = COALESCE(?, category), note = ? WHERE id = ?',
    [b.category === undefined ? null : oneOf(b.category, DOCUMENT_CATEGORIES, 'Category'), b.note === undefined ? d.note : str(b.note, 300), d.id]);
  res.json({ ok: true });
});

clientRecords.delete('/:id/documents/:docId', (req, res) => {
  assertPerm(req, 'delete');
  const d = visibleDoc(req);
  // Soft delete: the record stays for the audit trail; the file is removed from disk.
  run(`UPDATE documents SET deleted_at = datetime('now'), deleted_by = ? WHERE id = ?`, [req.user!.id, d.id]);
  try { fs.unlinkSync(path.join(DOC_DIR, d.storage_key)); } catch { /* already gone */ }
  audit(req.user!.id, 'document.delete', 'document', d.id, { client_id: d.client_id, filename: d.filename }, req.ip);
  res.json({ ok: true });
});

// ---------- notes / call log ----------
clientRecords.post('/:id/notes', (req, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  const b = req.body || {};
  const body = str(b.body, 4000);
  if (!body) throw bad('Write the note');
  // happened_at arrives as an ISO timestamp; stored in UTC like every other timestamp
  let at: string | undefined;
  if (b.happened_at) {
    const t = Date.parse(String(b.happened_at));
    if (Number.isNaN(t)) throw bad('Invalid date and time');
    if (t > Date.now() + 5 * 60_000) throw bad('The date and time cannot be in the future');
    at = new Date(t).toISOString().slice(0, 19).replace('T', ' ');
  }
  const nid = insert('client_notes', { client_id: id, kind: oneOf(b.kind || 'Note', NOTE_KINDS, 'Type')!, subject: str(b.subject, 160),
    body, happened_at: at, pinned: b.pinned ? 1 : 0, user_id: req.user!.id });
  res.status(201).json({ id: nid });
});

clientRecords.patch('/:id/notes/:noteId', (req, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  const n = get('SELECT * FROM client_notes WHERE id = ? AND client_id = ?', [Number(req.params.noteId), id]);
  if (!n) throw notFound('Note');
  const b = req.body || {};
  if ('body' in b || 'subject' in b) {
    if (n.user_id !== req.user!.id && !can(req.user, 'edit')) throw bad('Only the author or someone with edit rights can change this note');
    if (!n.user_id) throw bad('Received messages cannot be edited');
  }
  run('UPDATE client_notes SET body = ?, subject = ?, pinned = ? WHERE id = ?',
    [str(b.body, 4000) ?? n.body, b.subject === undefined ? n.subject : str(b.subject, 160), b.pinned === undefined ? n.pinned : b.pinned ? 1 : 0, n.id]);
  res.json({ ok: true });
});

clientRecords.delete('/:id/notes/:noteId', (req, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  const n = get('SELECT * FROM client_notes WHERE id = ? AND client_id = ?', [Number(req.params.noteId), id]);
  if (!n) throw notFound('Note');
  if (n.user_id !== req.user!.id && !can(req.user, 'delete')) throw bad('Only the author or someone with delete rights can remove this note');
  run('DELETE FROM client_notes WHERE id = ?', [n.id]);
  audit(req.user!.id, 'note.delete', 'client', id, { note_id: n.id, kind: n.kind });
  res.json({ ok: true });
});

// ---------- unified timeline ----------
// One stream per client: notes & calls, inbound email/WhatsApp, reminders sent, task changes, follow-ups,
// invoices, payments and documents. Newest first.
clientRecords.get('/:id/timeline', (req, res) => {
  const id = Number(req.params.id);
  assertClientVisible(req, id);
  const limit = Math.min(500, Number(req.query.limit) || 200);
  const billing = can(req.user, 'billing');
  const items = [
    ...all(`SELECT 'note' AS type, n.id, n.happened_at AS at, n.kind AS title, n.subject, n.body, n.pinned, n.user_id, u.name AS user_name
      FROM client_notes n LEFT JOIN users u ON u.id = n.user_id WHERE n.client_id = ? ORDER BY n.happened_at DESC LIMIT ?`, [id, limit]),
    ...all(`SELECT 'message' AS type, r.id, r.sent_at AS at, (CASE r.channel WHEN 'email' THEN 'Email sent' ELSE 'WhatsApp sent' END) AS title,
        r.subject, r.body, r.status, r.recipient, r.reminder_type, u.name AS user_name
      FROM reminders r LEFT JOIN users u ON u.id = r.user_id WHERE r.client_id = ? ORDER BY r.id DESC LIMIT ?`, [id, limit]),
    ...all(`SELECT 'task' AS type, h.id, h.at, h.field AS title, h.old_value, h.new_value, h.note AS body, t.reference_no, t.nature_of_work, t.id AS task_id,
        u.name AS user_name
      FROM task_history h JOIN tasks t ON t.id = h.task_id LEFT JOIN users u ON u.id = h.user_id WHERE t.client_id = ? ORDER BY h.id DESC LIMIT ?`, [id, limit]),
    ...all(`SELECT 'followup' AS type, f.id, f.at, COALESCE(f.topic, 'Follow-up') AS title, f.note AS body, u.name AS user_name
      FROM followups f LEFT JOIN users u ON u.id = f.user_id WHERE f.client_id = ? ORDER BY f.id DESC LIMIT ?`, [id, limit]),
    ...all(`SELECT 'document' AS type, d.id, d.uploaded_at AS at, 'Document uploaded' AS title, d.filename AS subject, d.category AS body, u.name AS user_name
      FROM documents d LEFT JOIN users u ON u.id = d.uploaded_by WHERE d.client_id = ? AND d.deleted_at IS NULL ORDER BY d.id DESC LIMIT ?`, [id, limit]),
    ...(billing ? [
      ...all(`SELECT 'invoice' AS type, i.id, i.created_at AS at, 'Invoice issued' AS title, i.invoice_no AS subject, i.total AS amount, i.status, u.name AS user_name
        FROM invoices i LEFT JOIN users u ON u.id = i.created_by WHERE i.client_id = ? ORDER BY i.id DESC LIMIT ?`, [id, limit]),
      ...all(`SELECT 'payment' AS type, p.id, p.created_at AS at, (CASE WHEN p.voided THEN 'Payment voided' ELSE 'Payment received' END) AS title,
          p.receipt_no AS subject, p.amount, p.mode AS body, u.name AS user_name
        FROM payments p LEFT JOIN users u ON u.id = p.created_by WHERE p.client_id = ? ORDER BY p.id DESC LIMIT ?`, [id, limit]),
    ] : []),
  ];
  items.sort((a: any, b: any) => (b.pinned || 0) - (a.pinned || 0) || String(b.at).localeCompare(String(a.at)));
  res.json({ rows: items.slice(0, limit) });
});
