export function fmtDate(d?: string | null): string {
  if (!d) return '—';
  const iso = d.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return d;
  const dt = new Date(iso + 'T00:00:00Z');
  if (Number.isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function fmtDateTime(d?: string | null): string {
  if (!d) return '—';
  const dt = new Date(d.includes('T') ? d : d.replace(' ', 'T') + 'Z');
  if (Number.isNaN(dt.getTime())) return d;
  return dt.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function fmtMonth(ym: string): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) return ym;
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, 1));
  return dt.toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });
}

export function fmtMoney(n?: number | null): string {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
  return '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export function initials(name?: string | null): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?';
}

const AVATAR_TINTS = [
  { bg: '#EAF1FA', ink: '#1D4478' },
  { bg: '#E3F3EA', ink: '#155033' },
  { bg: '#FDF0DE', ink: '#7A4200' },
  { bg: '#EEF0F4', ink: '#373D47' },
  { bg: '#E7F4F6', ink: '#15525C' },
  { bg: '#F7EAE8', ink: '#7A251E' },
];

export function avatarTone(name?: string | null): { bg: string; ink: string } {
  if (!name) return AVATAR_TINTS[3];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_TINTS[h % AVATAR_TINTS.length];
}

export type Tone = 'good' | 'warn' | 'bad' | 'info' | 'accent' | 'neutral';

export function statusTone(val?: string | null): Tone {
  if (!val) return 'neutral';
  const v = val.toLowerCase();
  if (
    v === 'completed' ||
    v === 'filed' ||
    v === 'done' ||
    v === 'active' ||
    v === 'payment done' ||
    v === 'full payment done' ||
    v === 'signed by client' ||
    v === 'fs approved by client' ||
    v === 'original return' ||
    v === 'nil filed' ||
    v === 'filed by last financials' ||
    v === 'converted' ||
    v === 'paid' ||
    v === 'received' ||
    v === 'verified' ||
    v === 'sent'
  ) {
    return 'good';
  }
  if (
    v === 'not filed' ||
    v === 'docs not received' ||
    v === 'amount not received' ||
    v === 'need to file' ||
    v === 'need to revise' ||
    v === 'no payment' ||
    v === 'docs pending' ||
    v === 'bank a/c not opened' ||
    v === 'left' ||
    v === 'client left' ||
    v === 'dropped' ||
    v === 'overdue' ||
    v === 'failed'
  ) {
    return 'bad';
  }
  if (
    v === 'pending' ||
    v === 'confirmation pending from client' ||
    v === 'senior approval pending' ||
    v === 'invoice shared – payment pending' ||
    v === 'partial payment done' ||
    v === 'issued' ||
    v === 'partially paid' ||
    v === 'tax payment pending' ||
    v === 'dsc pending' ||
    v === 'partial' ||
    v === 'partial docs collected' ||
    v === 'only photo collected' ||
    v === 'only bank statement collected' ||
    v === 'itr only pending' ||
    v === 'quotation not raised'
  ) {
    return 'warn';
  }
  if (
    v === 'ready to file' ||
    v === 'accounting done' ||
    v === 'computax done' ||
    v === 'fs sent to client' ||
    v === 'docs collected' ||
    v === 'both documents collected' ||
    v === 'json done' ||
    v === 'assigned' ||
    v === 'simulated'
  ) {
    return 'info';
  }
  if (v === 'new' || v === '1st year' || v === '15 month') {
    return 'accent';
  }
  return 'neutral';
}

export function isOverdue(dueDate?: string | null, status?: string | null, todayStr?: string): boolean {
  if (!dueDate || status === 'Completed') return false;
  const t = todayStr || new Date().toISOString().slice(0, 10);
  return dueDate < t;
}
