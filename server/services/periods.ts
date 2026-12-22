// Indian financial year (April–March) helpers and code generators.
import { getSetting, nextSeq } from '../db.ts';

export const today = () => new Date().toISOString().slice(0, 10);

/** '2025-26' for any date in Apr-2025..Mar-2026 */
export function fyOf(date: string | Date = new Date()): string {
  const d = typeof date === 'string' ? new Date(date + (date.length === 10 ? 'T00:00:00Z' : '')) : date;
  const y = d.getUTCFullYear();
  const start = d.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}
export const fyStartYear = (fy: string) => Number(fy.slice(0, 4));
export const fyBounds = (fy: string) => {
  const y = fyStartYear(fy);
  return { start: `${y}-04-01`, end: `${y + 1}-03-31` };
};
export const prevFy = (fy: string) => { const y = fyStartYear(fy) - 1; return `${y}-${String((y + 1) % 100).padStart(2, '0')}`; };
export const fyOfMonth = (ym: string) => fyOf(ym + '-01');

export function monthsOfFy(fy: string): string[] {
  const y = fyStartYear(fy);
  const out: string[] = [];
  for (let i = 0; i < 12; i++) {
    const m = ((3 + i) % 12) + 1;
    out.push(`${m >= 4 ? y : y + 1}-${String(m).padStart(2, '0')}`);
  }
  return out;
}

export function fyList(around = fyOf(), back = 3, fwd = 1): string[] {
  const y = fyStartYear(around);
  const out: string[] = [];
  for (let s = y + fwd; s >= y - back; s--) out.push(`${s}-${String((s + 1) % 100).padStart(2, '0')}`);
  return out;
}

/**
 * Client stage for a financial year (7.4, "Auto from date of incorporation").
 *  - Incorporated Apr–Dec of the FY  → 1st year
 *  - Incorporated Jan–Mar of the *previous* FY → 15 month (first FY extended to this March, Companies Act s.2(41))
 *  - Incorporated Jan–Mar of this FY or later → Incorporated after FY (first accounts fall in next FY)
 *  - Earlier → 2nd year (i.e. 2nd year onwards)
 */
export function clientStage(incDate: string | null | undefined, fy: string, left = false): string {
  if (left) return 'Client left';
  if (!incDate) return '2nd year';
  const y = fyStartYear(fy);
  const d = incDate.slice(0, 10);
  if (d >= `${y + 1}-01-01`) return 'Incorporated after FY';
  if (d >= `${y}-04-01`) return '1st year';
  if (d >= `${y}-01-01`) return '15 month';
  return '2nd year';
}

/** More than one year old? (2.9) */
export function entityAge(incDate: string | null | undefined): 'First year' | 'More than 1 year' | null {
  if (!incDate) return null;
  const one = new Date(incDate);
  one.setFullYear(one.getFullYear() + 1);
  return one > new Date() ? 'First year' : 'More than 1 year';
}

// ---------- codes ----------
export interface LeadCodeFormat { prefix: string; reset: 'continuous' | 'monthly' | 'yearly'; digits: number }
export const DEFAULT_LEAD_CODE_FORMAT: LeadCodeFormat = { prefix: 'LD', reset: 'continuous', digits: 4 };

/** LD-YYMM-NNNN (spec 5.1). Serial runs continuously unless the format setting says otherwise. */
export function newLeadCode(at = new Date()): string {
  const f = { ...DEFAULT_LEAD_CODE_FORMAT, ...getSetting<Partial<LeadCodeFormat>>('lead_code_format', {}) };
  const yymm = String(at.getFullYear() % 100).padStart(2, '0') + String(at.getMonth() + 1).padStart(2, '0');
  const seqName = f.reset === 'monthly' ? `lead:${yymm}` : f.reset === 'yearly' ? `lead:${fyOf(at)}` : 'lead';
  return `${f.prefix}-${yymm}-${String(nextSeq(seqName)).padStart(f.digits, '0')}`;
}

export function newTaskRef(at = new Date()): string {
  const yymm = String(at.getFullYear() % 100).padStart(2, '0') + String(at.getMonth() + 1).padStart(2, '0');
  return `TK-${yymm}-${String(nextSeq('task')).padStart(5, '0')}`;
}
