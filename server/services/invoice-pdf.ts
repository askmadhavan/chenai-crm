// GST invoice as a PDF (A4), attached to invoice emails and downloadable from the CRM and the client portal.
// Uses the PDF standard fonts, which have no ₹ glyph, so amounts are written "Rs.".
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { amountInWords, billingSettings } from './billing.ts';
import { stateName } from '../constants.ts';

const money = (n: number) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const d = (s?: string | null) => (s ? new Date(s + 'T00:00:00Z').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '-');

export async function renderInvoicePdf(detail: { invoice: any; lines: any[] }, opts: { quote?: boolean } = {}): Promise<Buffer> {
  const { invoice: inv, lines } = detail;
  const s = billingSettings();
  const balance = opts.quote || inv.status === 'Cancelled' ? 0 : Math.max(0, inv.total - inv.amount_paid);
  let qrPng: Buffer | null = null;
  if (s.upi_id && balance > 0) {
    const uri = `upi://pay?pa=${encodeURIComponent(s.upi_id)}&pn=${encodeURIComponent(s.legal_name)}&am=${balance.toFixed(2)}&cu=INR&tn=${encodeURIComponent(inv.invoice_no)}`;
    qrPng = await QRCode.toBuffer(uri, { margin: 0, width: 220, errorCorrectionLevel: 'M' });
  }

  const doc = new PDFDocument({ size: 'A4', margin: 42, info: { Title: `${inv.invoice_no} ${inv.bill_to_name}`, Author: s.legal_name } });
  const chunks: Buffer[] = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const L = 42, R = doc.page.width - 42, W = R - L;
  const ink = '#242424', muted = '#616161', head = '#0A2A66', line = '#E0E0E0';

  // header
  doc.fillColor(ink).font('Helvetica-Bold').fontSize(14).text(s.legal_name, L, 42, { width: W / 2 });
  doc.font('Helvetica').fontSize(9).fillColor(muted).text(s.address || '', { width: W / 2 });
  if (s.gst_registered && s.gstin) doc.fillColor(ink).text(`GSTIN: ${s.gstin}`);
  if (s.pan) doc.fillColor(ink).text(`PAN: ${s.pan}`);
  const contact = [s.phone, s.email].filter(Boolean).join('  ·  ');
  if (contact) doc.fillColor(muted).text(contact);
  const leftBottom = doc.y;

  doc.font('Helvetica-Bold').fontSize(16).fillColor(head).text(opts.quote ? 'Quotation' : inv.supply_type === 'none' ? 'Bill of Supply' : 'Tax Invoice', L + W / 2, 42, { width: W / 2, align: 'right' });
  if (!opts.quote && (inv.status === 'Paid' || inv.status === 'Cancelled'))
    doc.fontSize(10).fillColor(inv.status === 'Paid' ? '#107C10' : '#C50F1F').text(inv.status.toUpperCase(), { width: W / 2, align: 'right' });
  doc.font('Helvetica').fontSize(9).fillColor(ink);
  for (const [k, v] of [[opts.quote ? 'Quotation no' : 'Invoice no', inv.invoice_no], ['Date', d(inv.invoice_date)], [opts.quote ? 'Valid until' : 'Due date', d(inv.due_date)], ['Client code', inv.lead_code]])
    doc.text(`${k}:  ${v}`, L + W / 2, doc.y, { width: W / 2, align: 'right' });
  let y = Math.max(leftBottom, doc.y) + 10;
  doc.moveTo(L, y).lineTo(R, y).lineWidth(1.5).strokeColor(head).stroke();
  y += 12;

  // parties
  doc.font('Helvetica-Bold').fontSize(8).fillColor(muted).text('BILL TO', L, y);
  doc.text('PLACE OF SUPPLY', L + W / 2, y);
  doc.font('Helvetica-Bold').fontSize(10).fillColor(ink).text(inv.bill_to_name, L, y + 12, { width: W / 2 - 12 });
  doc.font('Helvetica').fontSize(9).text(inv.bill_to_address || '', { width: W / 2 - 12 });
  if (inv.bill_to_gstin) doc.text(`GSTIN: ${inv.bill_to_gstin}`);
  const pBottom = doc.y;
  doc.text(`${stateName(inv.place_of_supply)} (${inv.place_of_supply})`, L + W / 2, y + 12, { width: W / 2 });
  doc.fillColor(muted).text(inv.supply_type === 'intra' ? 'Intra-state: CGST + SGST' : inv.supply_type === 'inter' ? 'Inter-state: IGST' : 'Supplier not registered under GST', { width: W / 2 });
  y = Math.max(pBottom, doc.y) + 14;

  // lines table
  const taxed = inv.supply_type !== 'none';
  const cols = taxed
    ? [{ h: '#', w: 18 }, { h: 'Description', w: 200 }, { h: 'SAC', w: 50 }, { h: 'Qty', w: 30, r: true }, { h: 'Rate', w: 60, r: true }, { h: 'Taxable', w: 64, r: true }, { h: 'GST', w: 30, r: true }, { h: 'Tax', w: W - 452, r: true }]
    : [{ h: '#', w: 18 }, { h: 'Description', w: 262 }, { h: 'SAC', w: 60 }, { h: 'Qty', w: 40, r: true }, { h: 'Rate', w: 70, r: true }, { h: 'Amount', w: W - 450, r: true }];
  const row = (vals: string[], yy: number, bold = false) => {
    let x = L, h = 0;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(ink);
    vals.forEach((v, i) => {
      const c = cols[i];
      doc.text(v, x + 3, yy, { width: c.w - 6, align: c.r ? 'right' : 'left' });
      h = Math.max(h, doc.heightOfString(v, { width: c.w - 6 }));
      x += c.w;
    });
    return h;
  };
  doc.rect(L, y, W, 18).fill('#FAFAFA');
  row(cols.map((c) => c.h), y + 5, true);
  y += 18;
  lines.forEach((l, i) => {
    if (y > doc.page.height - 200) { doc.addPage(); y = 42; }
    const vals = taxed
      ? [String(i + 1), l.description, l.sac || '', String(l.qty), money(l.rate), money(l.amount), `${l.gst_rate}%`, money(l.tax)]
      : [String(i + 1), l.description, l.sac || '', String(l.qty), money(l.rate), money(l.amount)];
    const h = row(vals, y + 5);
    y += h + 10;
    doc.moveTo(L, y).lineTo(R, y).lineWidth(0.5).strokeColor(line).stroke();
  });

  // totals
  y += 10;
  const totals: [string, string, boolean?][] = [['Taxable value', money(inv.subtotal)]];
  if (inv.supply_type === 'intra') totals.push(['CGST', money(inv.cgst)], ['SGST', money(inv.sgst)]);
  if (inv.supply_type === 'inter') totals.push(['IGST', money(inv.igst)]);
  totals.push(['Total (Rs.)', money(inv.total), true]);
  if (!opts.quote && inv.amount_paid > 0 && inv.status !== 'Cancelled') totals.push(['Received', money(inv.amount_paid)], ['Balance due', money(balance), true]);
  let ty = y;
  for (const [k, v, b] of totals) {
    doc.font(b ? 'Helvetica-Bold' : 'Helvetica').fontSize(b ? 10 : 9).fillColor(ink);
    doc.text(k, R - 220, ty, { width: 110 });
    doc.text(v, R - 110, ty, { width: 110, align: 'right' });
    ty += b ? 16 : 13;
  }
  doc.font('Helvetica-Bold').fontSize(8).fillColor(muted).text('AMOUNT IN WORDS', L, y);
  doc.font('Helvetica-Oblique').fontSize(9).fillColor(ink).text(amountInWords(inv.total), L, y + 11, { width: W - 240 });
  if (inv.notes) doc.font('Helvetica').fontSize(8.5).fillColor(muted).text(inv.notes, { width: W - 240 });
  y = Math.max(ty, doc.y) + 18;

  // payment details + signature
  if (y > doc.page.height - 170) { doc.addPage(); y = 42; }
  let bx = L;
  if (qrPng) { doc.image(qrPng, L, y, { width: 84 }); bx = L + 96; }
  const bank = [s.bank_name && `Bank: ${s.bank_name}`, s.account_name && `A/c name: ${s.account_name}`, s.account_no && `A/c no: ${s.account_no}`,
    s.ifsc && `IFSC: ${s.ifsc}`, s.upi_id && `UPI: ${s.upi_id}`].filter(Boolean) as string[];
  if (opts.quote) bank.length = 0;
  if (inv.pay_link_url && balance > 0) bank.push(`Pay online: ${inv.pay_link_url}`);
  if (bank.length) {
    doc.font('Helvetica-Bold').fontSize(8).fillColor(muted).text('PAYMENT DETAILS', bx, y);
    doc.font('Helvetica').fontSize(9).fillColor(ink).text(bank.join('\n'), bx, y + 11, { width: 220 });
    if (qrPng) doc.fontSize(8).fillColor(muted).text('Scan with any UPI app to pay the balance.', { width: 220 });
  }
  doc.font('Helvetica').fontSize(9).fillColor(ink).text(`For ${s.legal_name}`, R - 200, y, { width: 200, align: 'right' });
  doc.moveTo(R - 160, y + 60).lineTo(R, y + 60).lineWidth(0.7).strokeColor(ink).stroke();
  doc.text('Authorised signatory', R - 200, y + 64, { width: 200, align: 'right' });
  if (s.footer_note) doc.fontSize(8).fillColor(muted).text(s.footer_note, L, Math.max(y + 100, doc.y + 20), { width: W, align: 'center' });

  doc.end();
  return done;
}
