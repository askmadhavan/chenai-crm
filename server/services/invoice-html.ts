// Printable GST tax invoice (A4). Served as a standalone HTML page (browser "Save as PDF") and reused as the
// HTML body when an invoice is emailed. Rule 46 fields: supplier name/address/GSTIN, serial number, date,
// recipient name/address/GSTIN, place of supply, SAC, taxable value, rate and amount of each tax, signature.
import QRCode from 'qrcode';
import { amountInWords, billingSettings } from './billing.ts';
import { stateName } from '../constants.ts';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const money = (n: number) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const d = (s?: string | null) => (s ? new Date(s + 'T00:00:00Z').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');

export async function renderInvoiceHtml(detail: { invoice: any; lines: any[]; payments: any[] }, opts: { forEmail?: boolean; quote?: boolean } = {}) {
  const { invoice: inv, lines } = detail;
  const s = billingSettings();
  const title = opts.quote ? 'Quotation' : inv.supply_type === 'none' ? 'Bill of Supply' : 'Tax Invoice';
  const balance = opts.quote || inv.status === 'Cancelled' ? 0 : Math.max(0, inv.total - inv.amount_paid);
  let qr = '';
  if (s.upi_id && balance > 0 && !opts.forEmail) {
    const uri = `upi://pay?pa=${encodeURIComponent(s.upi_id)}&pn=${encodeURIComponent(s.legal_name)}&am=${balance.toFixed(2)}&cu=INR&tn=${encodeURIComponent(inv.invoice_no)}`;
    qr = await QRCode.toString(uri, { type: 'svg', margin: 0, width: 112, errorCorrectionLevel: 'M' });
  }
  const taxCols = inv.supply_type === 'none' ? '' : '<th class="r">GST %</th><th class="r">Tax</th>';
  const rows = lines.map((l, i) => `<tr>
      <td>${i + 1}</td>
      <td>${esc(l.description)}${l.reference_no ? `<div class="muted">Ref ${esc(l.reference_no)}</div>` : ''}</td>
      <td class="mono">${esc(l.sac || '')}</td>
      <td class="r">${l.qty}</td><td class="r">${money(l.rate)}</td><td class="r">${money(l.amount)}</td>
      ${inv.supply_type === 'none' ? '' : `<td class="r">${l.gst_rate}%</td><td class="r">${money(l.tax)}</td>`}
    </tr>`).join('');
  const taxRows = inv.supply_type === 'intra'
    ? `<tr><td>CGST</td><td class="r">${money(inv.cgst)}</td></tr><tr><td>SGST</td><td class="r">${money(inv.sgst)}</td></tr>`
    : inv.supply_type === 'inter' ? `<tr><td>IGST</td><td class="r">${money(inv.igst)}</td></tr>` : '';
  const bank = [s.bank_name && `Bank: ${esc(s.bank_name)}`, s.account_name && `A/c name: ${esc(s.account_name)}`,
    s.account_no && `A/c no: <span class="mono">${esc(s.account_no)}</span>`, s.ifsc && `IFSC: <span class="mono">${esc(s.ifsc)}</span>`,
    s.upi_id && `UPI: <span class="mono">${esc(s.upi_id)}</span>`].filter(Boolean).join('<br>');

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(inv.invoice_no)} · ${esc(inv.bill_to_name)}</title>
<style>
  :root { --ink:#242424; --muted:#616161; --line:#E0E0E0; --head:#0A2A66; }
  * { box-sizing: border-box; }
  body { margin:0; background:#F5F5F5; color:var(--ink); font:13px/1.5 "Segoe UI", system-ui, -apple-system, sans-serif; }
  .sheet { background:#fff; max-width:820px; margin:24px auto; padding:36px 40px; box-shadow:0 1px 3px rgba(0,0,0,.08); }
  .bar { max-width:820px; margin:16px auto 0; display:flex; gap:8px; justify-content:flex-end; padding:0 16px; }
  .bar button { font:inherit; padding:7px 14px; border-radius:4px; border:1px solid #0A3D91; background:#0A3D91; color:#fff; cursor:pointer; }
  .bar button.ghost { background:#fff; color:#0A3D91; }
  h1 { font-size:20px; margin:0; color:var(--head); letter-spacing:-.01em; }
  .top { display:flex; justify-content:space-between; gap:24px; border-bottom:2px solid var(--head); padding-bottom:16px; }
  .firm b { font-size:16px; display:block; }
  .muted { color:var(--muted); font-size:12px; }
  .mono { font-family: "Cascadia Mono", Consolas, ui-monospace, monospace; }
  .meta { text-align:right; }
  .meta table { margin-left:auto; border-collapse:collapse; }
  .meta td { padding:1px 0 1px 12px; }
  .parties { display:grid; grid-template-columns:1fr 1fr; gap:24px; margin:18px 0; }
  .label { text-transform:uppercase; letter-spacing:.06em; font-size:11px; color:var(--muted); font-weight:600; margin-bottom:4px; }
  table.items { width:100%; border-collapse:collapse; margin-top:8px; }
  table.items th { background:#FAFAFA; text-align:left; font-size:12px; font-weight:600; border-bottom:1px solid var(--line); padding:8px 6px; }
  table.items td { border-bottom:1px solid var(--line); padding:8px 6px; vertical-align:top; }
  .r, table.items th.r { text-align:right; font-variant-numeric: tabular-nums; }
  .sum { display:flex; justify-content:space-between; gap:24px; margin-top:16px; }
  .sum table { border-collapse:collapse; min-width:260px; }
  .sum td { padding:4px 0; } .sum td.r { padding-left:24px; }
  .sum tr.total td { border-top:2px solid var(--ink); font-weight:700; font-size:15px; padding-top:8px; }
  .words { margin-top:6px; font-style:italic; }
  .foot { display:flex; justify-content:space-between; gap:24px; margin-top:28px; align-items:flex-end; }
  .sign { text-align:right; min-width:220px; } .sign .line { margin-top:48px; border-top:1px solid var(--ink); padding-top:4px; }
  .qr { display:flex; gap:12px; align-items:center; } .qr svg { width:112px; height:112px; }
  .stamp { display:inline-block; padding:2px 10px; border:2px solid; border-radius:4px; font-weight:700; letter-spacing:.08em; font-size:12px; margin-top:6px; }
  .stamp.paid { color:#107C10; } .stamp.cancelled { color:#C50F1F; }
  @media (max-width: 640px) { .sheet { padding:20px 16px; margin:12px 0; } .top, .sum, .foot { flex-direction:column; } .meta { text-align:left; } .meta table { margin-left:0; } .parties { grid-template-columns:1fr; } table.items { font-size:12px; } }
  @media print { body { background:#fff; } .bar { display:none; } .sheet { box-shadow:none; margin:0; max-width:none; padding:0; } @page { size:A4; margin:14mm; } }
</style></head><body>
${opts.forEmail ? '' : `<div class="bar"><button class="ghost" onclick="window.close()">Close</button><button onclick="window.print()">Print / Save as PDF</button></div>`}
<div class="sheet">
  <div class="top">
    <div class="firm">
      <b>${esc(s.legal_name)}</b>
      <div class="muted" style="white-space:pre-line">${esc(s.address)}</div>
      ${s.gst_registered && s.gstin ? `<div>GSTIN: <span class="mono">${esc(s.gstin)}</span></div>` : ''}
      ${s.pan ? `<div>PAN: <span class="mono">${esc(s.pan)}</span></div>` : ''}
      <div class="muted">${[s.phone, s.email].filter(Boolean).map(esc).join(' · ')}</div>
    </div>
    <div class="meta">
      <h1>${title}</h1>
      ${inv.status === 'Paid' ? '<div class="stamp paid">PAID</div>' : inv.status === 'Cancelled' ? '<div class="stamp cancelled">CANCELLED</div>' : ''}
      <table>
        <tr><td class="muted">${opts.quote ? 'Quotation no' : 'Invoice no'}</td><td class="mono"><b>${esc(inv.invoice_no)}</b></td></tr>
        <tr><td class="muted">Date</td><td>${d(inv.invoice_date)}</td></tr>
        <tr><td class="muted">${opts.quote ? 'Valid until' : 'Due date'}</td><td>${d(inv.due_date)}</td></tr>
        <tr><td class="muted">Client code</td><td class="mono">${esc(inv.lead_code)}</td></tr>
      </table>
    </div>
  </div>
  <div class="parties">
    <div>
      <div class="label">Bill to</div>
      <b>${esc(inv.bill_to_name)}</b>
      <div style="white-space:pre-line">${esc(inv.bill_to_address || '')}</div>
      ${inv.bill_to_gstin ? `<div>GSTIN: <span class="mono">${esc(inv.bill_to_gstin)}</span></div>` : ''}
    </div>
    <div>
      <div class="label">Place of supply</div>
      <div>${esc(stateName(inv.place_of_supply))} (${esc(inv.place_of_supply)})</div>
      ${inv.supply_type !== 'none' ? `<div class="muted">${inv.supply_type === 'intra' ? 'Intra-state supply: CGST + SGST' : 'Inter-state supply: IGST'}</div>` : '<div class="muted">Supplier not registered under GST</div>'}
    </div>
  </div>
  <table class="items">
    <thead><tr><th>#</th><th>Description</th><th>SAC</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Taxable value</th>${taxCols}</tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="sum">
    <div style="max-width:420px">
      <div class="label">Amount in words</div>
      <div class="words">${esc(amountInWords(inv.total))}</div>
      ${inv.notes ? `<div style="margin-top:12px"><div class="label">Notes</div><div style="white-space:pre-line">${esc(inv.notes)}</div></div>` : ''}
    </div>
    <table>
      <tr><td>Taxable value</td><td class="r">${money(inv.subtotal)}</td></tr>
      ${taxRows}
      <tr class="total"><td>Total (₹)</td><td class="r">${money(inv.total)}</td></tr>
      ${!opts.quote && inv.amount_paid > 0 && inv.status !== 'Cancelled' ? `<tr><td>Received</td><td class="r">${money(inv.amount_paid)}</td></tr><tr><td><b>Balance due</b></td><td class="r"><b>${money(balance)}</b></td></tr>` : ''}
    </table>
  </div>
  <div class="foot">
    <div class="qr">
      ${qr}
      ${bank && !opts.quote ? `<div><div class="label">Payment details</div>${bank}${qr ? '<div class="muted">Scan with any UPI app to pay the balance.</div>' : ''}</div>` : ''}
      ${!opts.quote && inv.pay_link_url && balance > 0 ? `<div><a href="${esc(inv.pay_link_url)}" style="display:inline-block;padding:8px 16px;border-radius:4px;background:#0A3D91;color:#fff;text-decoration:none;font-weight:600">Pay online (UPI, card, netbanking)</a></div>` : ''}
      ${opts.quote ? '<div class="muted" style="max-width:360px">Prices are exclusive of government fees unless stated. To accept, reply to this email or accept in the client portal.</div>' : ''}
    </div>
    <div class="sign">For <b>${esc(s.legal_name)}</b><div class="line">Authorised signatory</div></div>
  </div>
  ${s.footer_note ? `<p class="muted" style="margin-top:24px;text-align:center">${esc(s.footer_note)}</p>` : ''}
</div></body></html>`;
}
