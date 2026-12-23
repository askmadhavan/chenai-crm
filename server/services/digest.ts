// Morning email per staff member: overdue tasks, tasks due today and in the next 3 days, unread notifications.
import { all, get, getSetting } from '../db.ts';
import { sendInternalEmail } from './messaging.ts';
import { today } from './periods.ts';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function digestFor(userId: number) {
  const t = today();
  const tasks = all(`SELECT t.reference_no, t.nature_of_work, t.due_date, t.status, COALESCE(c.name, l.name) AS who FROM tasks t
    LEFT JOIN clients c ON c.id = t.client_id LEFT JOIN leads l ON l.id = t.lead_id
    WHERE t.assignee_id = ? AND t.status != 'Completed' AND t.due_date IS NOT NULL AND t.due_date <= date(?, '+3 days') ORDER BY t.due_date`, [userId, t]);
  const unread = get<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [userId])!.n;
  return { overdue: tasks.filter((x) => x.due_date < t), today: tasks.filter((x) => x.due_date === t), soon: tasks.filter((x) => x.due_date > t), unread };
}

export async function sendDigests() {
  const firm = getSetting('firm_name', 'Earendil');
  let sent = 0;
  for (const u of all(`SELECT id, name, email FROM users WHERE active = 1 AND notify_digest = 1`)) {
    const d = digestFor(u.id);
    if (!d.overdue.length && !d.today.length && !d.soon.length) continue;
    const section = (title: string, rows: any[]) => rows.length
      ? `<h3 style="font-size:14px;margin:16px 0 6px">${title} (${rows.length})</h3><ul style="margin:0;padding-left:18px">${rows.map((r) =>
        `<li>${esc(r.nature_of_work)} · ${esc(r.who ?? '')} <span style="color:#616161">(${esc(r.reference_no)}, due ${esc(r.due_date)}, ${esc(r.status)})</span></li>`).join('')}</ul>` : '';
    const html = `<div style="font:14px/1.5 Segoe UI,system-ui,sans-serif;color:#242424"><p>Good morning ${esc(u.name)},</p>
      ${section('Overdue', d.overdue)}${section('Due today', d.today)}${section('Due in the next 3 days', d.soon)}
      ${d.unread ? `<p style="margin-top:16px">You have ${d.unread} unread notification${d.unread === 1 ? '' : 's'} in the CRM.</p>` : ''}
      <p style="color:#616161;font-size:12px;margin-top:20px">You can turn this email off from your user menu → Notifications in ${esc(firm)} CRM.</p></div>`;
    const text = [`Overdue: ${d.overdue.length}`, `Due today: ${d.today.length}`, `Due in 3 days: ${d.soon.length}`].join('\n');
    const r = await sendInternalEmail(u.email, `${firm} CRM: ${d.overdue.length} overdue, ${d.today.length} due today`, text, html);
    if (r.status !== 'failed') sent++;
  }
  return sent;
}
