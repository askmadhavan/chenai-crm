// Admin-defined custom fields on clients and leads. Values are validated by type and stored as text.
import { all, get, run } from '../db.ts';
import { bad } from '../http.ts';

export const CUSTOM_ENTITIES = ['client', 'lead'] as const;
export type CustomEntity = (typeof CUSTOM_ENTITIES)[number];
export const CUSTOM_TYPES = ['text', 'number', 'date', 'select', 'checkbox'] as const;

export interface CustomField { id: number; entity: CustomEntity; key: string; label: string; type: string; options: string[]; required: number; sort: number; active: number }

export function listFields(entity: CustomEntity, includeInactive = false): CustomField[] {
  return all(`SELECT * FROM custom_fields WHERE entity = ? ${includeInactive ? '' : 'AND active = 1'} ORDER BY sort, id`, [entity])
    .map((f) => ({ ...f, options: JSON.parse(f.options || '[]') }));
}

/** { key: value } for one record (active fields only). */
export function valuesFor(entity: CustomEntity, id: number): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const r of all(`SELECT f.key, v.value FROM custom_fields f LEFT JOIN custom_values v ON v.field_id = f.id AND v.entity = ? AND v.entity_id = ?
      WHERE f.entity = ? AND f.active = 1`, [entity, id, entity])) out[r.key] = r.value ?? null;
  return out;
}

/** entity_id → { key: value } for many records at once (list views / export). */
export function valuesForMany(entity: CustomEntity): Map<number, Record<string, string | null>> {
  const m = new Map<number, Record<string, string | null>>();
  for (const r of all(`SELECT v.entity_id, f.key, v.value FROM custom_values v JOIN custom_fields f ON f.id = v.field_id
      WHERE v.entity = ? AND f.active = 1`, [entity])) {
    const o = m.get(r.entity_id) ?? {};
    o[r.key] = r.value;
    m.set(r.entity_id, o);
  }
  return m;
}

function normalise(f: CustomField, raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const v = String(raw).trim();
  switch (f.type) {
    case 'number': if (!Number.isFinite(Number(v))) throw bad(`${f.label} must be a number`); return String(Number(v));
    case 'date': if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) throw bad(`${f.label} must be a date`); return v;
    case 'select': if (!f.options.includes(v)) throw bad(`${f.label} must be one of: ${f.options.join(', ')}`); return v;
    case 'checkbox': return raw === true || v === '1' || v === 'true' || v === 'Yes' ? 'Yes' : 'No';
    default: return v.slice(0, 500);
  }
}

/** Save values for the keys present in `values`; required fields must not end up empty. */
export function saveValues(entity: CustomEntity, id: number, values: Record<string, unknown>, enforceRequired = true) {
  const fields = listFields(entity);
  const current = valuesFor(entity, id);
  for (const f of fields) {
    const next = f.key in values ? normalise(f, values[f.key]) : current[f.key] ?? null;
    if (enforceRequired && f.required && (next === null || next === 'No' && f.type !== 'checkbox')) throw bad(`${f.label} is required`);
    if (!(f.key in values)) continue;
    if (next === null) run('DELETE FROM custom_values WHERE entity = ? AND entity_id = ? AND field_id = ?', [entity, id, f.id]);
    else run(`INSERT INTO custom_values (entity, entity_id, field_id, value) VALUES (?,?,?,?)
      ON CONFLICT(entity, entity_id, field_id) DO UPDATE SET value = excluded.value`, [entity, id, f.id, next]);
  }
  return valuesFor(entity, id);
}

export function saveField(b: any, id?: number) {
  const entity = b.entity as CustomEntity;
  if (!id && !CUSTOM_ENTITIES.includes(entity)) throw bad('Entity must be client or lead');
  const label = String(b.label ?? '').trim().slice(0, 60);
  if (!id && !label) throw bad('Enter a label');
  const type = b.type ?? 'text';
  if (!CUSTOM_TYPES.includes(type)) throw bad(`Type must be one of: ${CUSTOM_TYPES.join(', ')}`);
  const options = Array.isArray(b.options) ? b.options.map((o: unknown) => String(o).trim()).filter(Boolean).slice(0, 50) : [];
  if (type === 'select' && !options.length && b.options !== undefined) throw bad('Add at least one option for a dropdown');
  if (id) {
    const f = get('SELECT * FROM custom_fields WHERE id = ?', [id]);
    if (!f) throw bad('Unknown field');
    run('UPDATE custom_fields SET label = ?, options = ?, required = ?, sort = ?, active = ? WHERE id = ?', [
      label || f.label, b.options === undefined ? f.options : JSON.stringify(options), b.required === undefined ? f.required : b.required ? 1 : 0,
      b.sort === undefined ? f.sort : Number(b.sort) || 0, b.active === undefined ? f.active : b.active ? 1 : 0, id]);
    return id;
  }
  if (type === 'select' && !options.length) throw bad('Add at least one option for a dropdown');
  const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'field';
  if (get('SELECT 1 FROM custom_fields WHERE entity = ? AND key = ?', [entity, key])) throw bad('A field with this label already exists');
  if ((get<{ n: number }>('SELECT COUNT(*) AS n FROM custom_fields WHERE entity = ?', [entity])!.n) >= 30) throw bad('At most 30 custom fields per record type');
  return Number(run('INSERT INTO custom_fields (entity, key, label, type, options, required, sort) VALUES (?,?,?,?,?,?,?)',
    [entity, key, label, type, JSON.stringify(options), b.required ? 1 : 0, Number(b.sort) || 0]).lastInsertRowid);
}
