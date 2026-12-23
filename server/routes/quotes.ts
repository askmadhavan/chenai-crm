// Quotations API (staff). Clients accept or decline from the portal (see portal.ts).
import { Router } from 'express';
import { all, get } from '../db.ts';
import { assertPerm, bad, clientScope, leadScope, notFound, paginate, requireAuth, requirePerm } from '../http.ts';
import { audit } from '../services/security.ts';
import { createTasksFromQuote, decideQuote, quoteDetail, quoteHtml, quotePdf, saveQuote, sendQuote } from '../services/quotes.ts';
import { createTask } from './tasks.ts';

export const quotes = Router();
quotes.use(requireAuth);

function visibility(req: any) {
  const cs = clientScope(req), ls = leadScope(req);
  return { sql: `((q.client_id IS NOT NULL AND EXISTS (SELECT 1 FROM clients c WHERE c.id = q.client_id AND ${cs.sql}))
    OR (q.lead_id IS NOT NULL AND EXISTS (SELECT 1 FROM leads l WHERE l.id = q.lead_id AND ${ls.sql})))`, params: [...cs.params, ...ls.params] };
}
function visibleQuote(req: any, id: number) {
  const v = visibility(req);
  if (!get(`SELECT 1 FROM quotes q WHERE q.id = ? AND ${v.sql}`, [id, ...v.params])) throw notFound('Quotation');
  return quoteDetail(id);
}

quotes.get('/', (req, res) => {
  const v = visibility(req);
  const q = req.query as Record<string, string>;
  const where = [v.sql]; const p: unknown[] = [...v.params];
  if (q.status) { where.push('q.status = ?'); p.push(q.status); }
  if (q.client_id) { where.push('q.client_id = ?'); p.push(Number(q.client_id)); }
  if (q.lead_id) { where.push('q.lead_id = ?'); p.push(Number(q.lead_id)); }
  if (q.q) { const like = `%${q.q}%`; where.push('(q.quote_no LIKE ? OR q.bill_to_name LIKE ?)'); p.push(like, like); }
  const pg = paginate(req, 500);
  const total = get<{ n: number }>(`SELECT COUNT(*) AS n FROM quotes q WHERE ${where.join(' AND ')}`, p)!.n;
  const rows = all(`SELECT q.*, COALESCE(c.name, l.name) AS party_name, COALESCE(c.lead_code, l.lead_code) AS lead_code FROM quotes q
    LEFT JOIN clients c ON c.id = q.client_id LEFT JOIN leads l ON l.id = q.lead_id WHERE ${where.join(' AND ')}
    ORDER BY q.id DESC LIMIT ? OFFSET ?`, [...p, pg.limit, pg.offset]);
  const summary = get(`SELECT COALESCE(SUM(CASE WHEN q.status = 'Sent' THEN q.total END), 0) AS open_value,
      COALESCE(SUM(q.status = 'Sent'), 0) AS open_count, COALESCE(SUM(CASE WHEN q.status = 'Accepted' THEN q.total END), 0) AS accepted_value,
      COALESCE(SUM(q.status = 'Accepted'), 0) AS accepted, COALESCE(SUM(q.status = 'Declined'), 0) AS declined
    FROM quotes q WHERE ${v.sql}`, v.params);
  res.json({ rows, total, summary, page: pg.page, limit: pg.limit, pages: Math.max(1, Math.ceil(total / pg.limit)) });
});

quotes.post('/', requirePerm('create'), (req, res) => {
  const b = req.body || {};
  if (b.client_id) { const cs = clientScope(req); if (!get(`SELECT 1 FROM clients c WHERE c.id = ? AND ${cs.sql}`, [Number(b.client_id), ...cs.params])) throw notFound('Client'); }
  if (b.lead_id) { const ls = leadScope(req); if (!get(`SELECT 1 FROM leads l WHERE l.id = ? AND ${ls.sql}`, [Number(b.lead_id), ...ls.params])) throw notFound('Lead'); }
  const id = saveQuote(b, req.user!.id);
  audit(req.user!.id, 'quote.create', 'quote', id, null, req.ip);
  res.status(201).json(quoteDetail(id));
});
quotes.get('/:id', (req, res) => res.json(visibleQuote(req, Number(req.params.id))));
quotes.patch('/:id', (req, res) => {
  assertPerm(req, 'edit');
  const id = Number(req.params.id);
  visibleQuote(req, id);
  const b = { ...(req.body || {}) };
  delete b.client_id; delete b.lead_id;
  saveQuote(b, req.user!.id, id);
  res.json(quoteDetail(id));
});
quotes.get('/:id/print', async (req, res) => { const id = Number(req.params.id); visibleQuote(req, id); res.type('html').send(await quoteHtml(id)); });
quotes.get('/:id/pdf', async (req, res) => {
  const d = visibleQuote(req, Number(req.params.id));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${d.quote.quote_no.replace(/\//g, '-')}.pdf"`);
  res.send(await quotePdf(d.quote.id));
});
quotes.post('/:id/send', async (req, res) => {
  const id = Number(req.params.id);
  visibleQuote(req, id);
  const r = await sendQuote(id, { to: req.body?.to, userId: req.user!.id });
  audit(req.user!.id, 'quote.send', 'quote', id, { to: r.to, status: r.status }, req.ip);
  res.json(r);
});
quotes.post('/:id/decision', (req, res) => {
  assertPerm(req, 'edit');
  const id = Number(req.params.id);
  visibleQuote(req, id);
  const decision = req.body?.decision === 'Declined' ? 'Declined' : req.body?.decision === 'Accepted' ? 'Accepted' : null;
  if (!decision) throw bad('Decision must be Accepted or Declined');
  decideQuote(id, decision, `${req.user!.name} (recorded by staff)`, req.body?.reason);
  audit(req.user!.id, `quote.${decision.toLowerCase()}`, 'quote', id, null, req.ip);
  res.json(quoteDetail(id));
});
quotes.post('/:id/tasks', requirePerm('create'), (req, res) => {
  const id = Number(req.params.id);
  visibleQuote(req, id);
  const created = createTasksFromQuote(id, Number(req.body?.assignee_id), req.user!, createTask);
  audit(req.user!.id, 'quote.tasks', 'quote', id, { tasks: created.length }, req.ip);
  res.status(201).json({ tasks: created });
});
