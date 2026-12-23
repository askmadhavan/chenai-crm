import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export interface BillingMeta {
  online_payments?: boolean;
  settings: { gst_registered: boolean; state_code: string; default_sac: string; default_gst_rate: number; payment_terms_days: number; configured: boolean };
  states: { code: string; name: string }[];
  modes: string[];
  gstRates: number[];
  statuses: string[];
}

export interface InvoiceRow {
  id: number;
  invoice_no: string;
  client_id: number;
  client_name: string;
  lead_code: string;
  invoice_date: string;
  due_date: string | null;
  place_of_supply: string;
  supply_type: 'intra' | 'inter' | 'none';
  bill_to_name: string;
  bill_to_address: string | null;
  bill_to_gstin: string | null;
  subtotal: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  amount_paid: number;
  balance: number;
  status: 'Issued' | 'Partially paid' | 'Paid' | 'Cancelled';
  notes: string | null;
  cancel_reason: string | null;
  emailed_at: string | null;
  created_at: string;
  created_by_name?: string | null;
  poc_email?: string | null;
}

export interface InvoiceLine {
  id: number;
  task_id: number | null;
  reference_no: string | null;
  description: string;
  sac: string | null;
  qty: number;
  rate: number;
  gst_rate: number;
  amount: number;
  tax: number;
}

export interface PaymentRow {
  id: number;
  receipt_no: string;
  client_id: number;
  client_name?: string;
  lead_code?: string;
  invoice_id: number | null;
  invoice_no?: string | null;
  amount: number;
  paid_on: string;
  mode: string;
  reference: string | null;
  note: string | null;
  voided: number;
  void_reason: string | null;
  created_by_name?: string | null;
}

export interface InvoiceDetail {
  invoice: InvoiceRow;
  lines: InvoiceLine[];
  payments: PaymentRow[];
}

export interface UnbilledTask {
  id: number;
  reference_no: string;
  nature_of_work: string;
  client_id: number;
  client_name: string;
  lead_code: string;
  completed_at: string | null;
  fee_amount: number | null;
  advance_amount: number | null;
  period_fy: string | null;
  period_month: string | null;
}

export interface LedgerResponse {
  rows: { date: string; kind: 'invoice' | 'payment'; ref: string; id: number; debit: number; credit: number; balance: number; detail: string }[];
  invoices: { id: number; invoice_no: string; invoice_date: string; due_date: string | null; total: number; amount_paid: number; status: string }[];
  payments: PaymentRow[];
  summary: { invoiced: number; received: number; balance: number; unapplied: number; overdue: number };
}

export function useBillingMeta(enabled = true) {
  return useQuery({ queryKey: ['billing', 'meta'], queryFn: () => api<BillingMeta>('/billing/meta'), staleTime: 60_000, enabled });
}

/** ₹ with two decimals, Indian grouping. */
export function inr(n?: number | null): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return '₹' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Client-side preview of the server's tax calculation. */
export function previewTotals(lines: { qty: number; rate: number; gst_rate: number }[], supply: 'intra' | 'inter' | 'none') {
  let subtotal = 0, cgst = 0, sgst = 0, igst = 0;
  for (const l of lines) {
    const amount = r2((Number(l.qty) || 0) * (Number(l.rate) || 0));
    subtotal += amount;
    if (supply === 'inter') igst += r2((amount * l.gst_rate) / 100);
    else if (supply === 'intra') { const h = r2((amount * l.gst_rate) / 200); cgst += h; sgst += h; }
  }
  subtotal = r2(subtotal); cgst = r2(cgst); sgst = r2(sgst); igst = r2(igst);
  return { subtotal, cgst, sgst, igst, total: r2(subtotal + cgst + sgst + igst) };
}

export const openInvoicePrint = (id: number) => window.open(`/api/billing/invoices/${id}/print`, '_blank', 'noopener');
