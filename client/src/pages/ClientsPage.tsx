import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { BulkClientsBar } from '../components/Platform';
import { api, downloadExcel, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate } from '../lib/format';
import type { ClientListRow } from '../lib/types';
import { AutoMark, EmptyState, ErrorBox, LoadingTable, Modal, PageHead, Pagination, StaffAvatar, StatusPill } from '../components/ui';

export function ClientsPage() {
  const { meta, can } = useAuth();
  const nav = useNavigate();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [sp, setSp] = useSearchParams();

  const [qText, setQText] = useState('');
  const [status, setStatus] = useState('Active');
  const [entityType, setEntityType] = useState('');
  const [gst, setGst] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [newOpen, setNewOpen] = useState(() => sp.get('new') === '1');

  useEffect(() => {
    setPage(1);
  }, [qText, status, entityType, gst, assignedTo, limit]);

  useEffect(() => {
    if (sp.get('new') === '1') {
      setNewOpen(true);
      const next = new URLSearchParams(sp);
      next.delete('new');
      setSp(next, { replace: true });
    }
  }, [sp, setSp]);

  const q = useQuery({
    queryKey: ['clients', { q: qText, status, entity_type: entityType, gst, assigned_to: assignedTo, page, limit }],
    queryFn: () =>
      api<{ rows: ClientListRow[]; total: number; page: number; limit: number; pages: number }>(
        `/clients${qs({ q: qText.trim(), status, entity_type: entityType, gst, assigned_to: assignedTo, page, limit })}`,
      ),
  });

  const rows = q.data?.rows || [];
  const total = q.data?.total ?? rows.length;
  const pages = q.data?.pages ?? 1;

  const handleExport = async () => {
    try {
      const full = await api<{ rows: ClientListRow[] }>(
        `/clients${qs({ q: qText.trim(), status, entity_type: entityType, gst, assigned_to: assignedTo, page: 1, limit: 10000 })}`,
      );
      await downloadExcel('clients', [
        {
          name: 'Clients',
          columns: [
            { key: 'lead_code', label: 'Lead code', width: 16 },
            { key: 'name', label: 'Client name', width: 32 },
            { key: 'entity_type', label: 'Entity type', width: 18 },
            { key: 'entity_age', label: 'Entity age', width: 16 },
            { key: 'status', label: 'Status', width: 10 },
            { key: 'pan', label: 'PAN', width: 14 },
            { key: 'cin', label: 'CIN / LLPIN', width: 24 },
            { key: 'incorporation_date', label: 'Incorporation date', type: 'date', width: 16 },
            { key: 'gstin', label: 'GSTIN', width: 18 },
            { key: 'poc_name', label: 'Point of contact', width: 20 },
            { key: 'poc_mobile', label: 'Mobile', width: 15 },
            { key: 'poc_email', label: 'Email', width: 24 },
            { key: 'referred_by', label: 'Referred by', width: 18 },
            { key: 'kyc_status', label: 'KYC', width: 12 },
            { key: 'assigned_to_name', label: 'Assigned to', width: 18 },
          ],
          rows: full.rows as any[],
        },
      ]);
      toast.success('Exported clients.xlsx');
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  return (
    <div className="page wide stack">
      <PageHead
        title="Clients"
        actions={
          <>
            {can('export') && (
              <button type="button" className="btn" onClick={handleExport} disabled={!rows.length}>
                <Download size={14} strokeWidth={1.5} />
                <span>Export Excel</span>
              </button>
            )}
            {can('create') && (
              <button type="button" className="btn primary" onClick={() => setNewOpen(true)}>
                <Plus size={15} strokeWidth={1.5} />
                <span>New client</span>
              </button>
            )}
          </>
        }
      />

      <div className="panel">
        <div className="filters">
          <input
            className="input grow"
            placeholder="Search name, lead code, PAN, GSTIN, CIN, or contact…"
            value={qText}
            onChange={(e) => setQText(e.target.value)}
          />
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            <option value="Active">Active</option>
            <option value="Left">Left</option>
          </select>
          <select className="input" value={entityType} onChange={(e) => setEntityType(e.target.value)}>
            <option value="">All entity types</option>
            {(meta?.entityTypes || []).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select className="input" value={gst} onChange={(e) => setGst(e.target.value)}>
            <option value="">GST: Any</option>
            <option value="yes">GST registered</option>
            <option value="no">Not registered</option>
          </select>
          <select className="input" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
            <option value="">All owners</option>
            {(meta?.users || []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </div>

        {q.error && (
          <div className="panel-body">
            <ErrorBox error={q.error} onRetry={() => q.refetch()} />
          </div>
        )}
        {q.isLoading ? (
          <LoadingTable cols={8} rows={8} />
        ) : !rows.length ? (
          <EmptyState
            title="No clients found"
            desc="Adjust your filters or add a new client record."
            action={
              can('create') ? (
                <button type="button" className="btn primary" onClick={() => setNewOpen(true)}>
                  New client
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            {selected.size > 0 && <BulkClientsBar ids={[...selected]} onDone={() => setSelected(new Set())} />}
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr>
                    {can('edit') && (
                      <th style={{ width: 36 }}>
                        <input type="checkbox" aria-label="Select all on this page" checked={rows.length > 0 && rows.every((r) => selected.has(r.id))}
                          onChange={(e) => setSelected(e.target.checked ? new Set([...selected, ...rows.map((r) => r.id)]) : new Set([...selected].filter((id) => !rows.some((r) => r.id === id))))} />
                      </th>
                    )}
                    <th className="sticky-col">Client &amp; lead code</th>
                    <th>PAN / CIN</th>
                    <th>GSTIN</th>
                    <th>Point of contact</th>
                    <th>INC-20A / Auditor</th>
                    <th>Assigned to</th>
                    <th className="num">Open</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id} className="clickable" onClick={() => nav(`/clients/${c.id}`)}>
                      {can('edit') && (
                        <td onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" aria-label={`Select ${c.name}`} checked={selected.has(c.id)}
                            onChange={() => setSelected((s) => { const n = new Set(s); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })} />
                        </td>
                      )}
                      <td className="sticky-col">
                        <div className="cell-title" title={c.name}>
                          <Link className="link" to={`/clients/${c.id}`} onClick={(e) => e.stopPropagation()}>
                            {c.name}
                          </Link>
                        </div>
                        <div className="cell-sub">
                          <span className="mono">{c.lead_code}</span> · {c.entity_type}
                          {c.entity_age ? ` · ${c.entity_age}` : ''}
                        </div>
                      </td>
                      <td>
                        <div className="mono">{c.pan || '—'}</div>
                        {c.cin && <div className="cell-sub mono">{c.cin}</div>}
                      </td>
                      <td className="mono">{c.gst_registered ? c.gstin || 'Yes' : <span className="faint">No</span>}</td>
                      <td>
                        <div className="cell-title" style={{ fontWeight: 400 }} title={c.poc_name || undefined}>
                          {c.poc_name || '—'}
                        </div>
                        <div className="cell-sub tnum">{c.poc_mobile || c.poc_email || ''}</div>
                      </td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <StatusPill value={c.inc20a_filed ? 'Filed' : 'Not filed'} auto />
                          {c.auditor_by_earendil ? <StatusPill value="Auditor" tone="info" auto /> : null}
                        </div>
                      </td>
                      <td>
                        {c.assigned_to_name ? (
                          <div className="row" style={{ gap: 7 }}>
                            <StaffAvatar name={c.assigned_to_name} size={22} />
                            <span className="nowrap">{c.assigned_to_name}</span>
                          </div>
                        ) : (
                          <span className="faint">—</span>
                        )}
                      </td>
                      <td className="num tnum">{c.open_tasks || 0}</td>
                      <td>
                        <StatusPill value={c.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} limit={limit} total={total} pages={pages} onPage={setPage} onLimit={setLimit} />
          </>
        )}
      </div>

      <ClientFormModal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        onSaved={(id) => {
          nav(`/clients/${id}`);
        }}
      />
    </div>
  );
}

export function ClientFormModal({
  open,
  onClose,
  initial,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  initial?: any;
  onSaved?: (id: number) => void;
}) {
  const { meta } = useAuth();
  const qc = useQueryClient();
  const isEdit = !!initial?.id;

  const [name, setName] = useState('');
  const [entityType, setEntityType] = useState('Private Limited');
  const [address, setAddress] = useState('');
  const [activity, setActivity] = useState('');
  const [pan, setPan] = useState('');
  const [incDate, setIncDate] = useState('');
  const [cin, setCin] = useState('');
  const [website, setWebsite] = useState('');
  const [gstReg, setGstReg] = useState(false);
  const [gstin, setGstin] = useState('');
  const [gstDate, setGstDate] = useState('');
  const [gstScheme, setGstScheme] = useState('Monthly');
  const [status, setStatus] = useState('Active');
  const [leftReason, setLeftReason] = useState('');
  const [pocName, setPocName] = useState('');
  const [pocMobile, setPocMobile] = useState('');
  const [pocEmail, setPocEmail] = useState('');
  const [pocDesig, setPocDesig] = useState('');
  const [referredBy, setReferredBy] = useState('');
  const [kycStatus, setKycStatus] = useState('Pending');
  const [assignedTo, setAssignedTo] = useState('');
  const [assignedIntern, setAssignedIntern] = useState('');
  const [itrPreparer, setItrPreparer] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(initial?.name || '');
    setEntityType(initial?.entity_type || 'Private Limited');
    setAddress(initial?.registered_address || '');
    setActivity(initial?.nature_of_activity || '');
    setPan(initial?.pan || '');
    setIncDate(initial?.incorporation_date || '');
    setCin(initial?.cin || '');
    setWebsite(initial?.website || '');
    setGstReg(!!initial?.gst_registered);
    setGstin(initial?.gstin || '');
    setGstDate(initial?.gst_reg_date || '');
    setGstScheme(initial?.gst_scheme || 'Monthly');
    setStatus(initial?.status || 'Active');
    setLeftReason(initial?.left_reason || '');
    setPocName(initial?.poc_name || '');
    setPocMobile(initial?.poc_mobile || '');
    setPocEmail(initial?.poc_email || '');
    setPocDesig(initial?.poc_designation || '');
    setReferredBy(initial?.referred_by || '');
    setKycStatus(initial?.kyc_status || 'Pending');
    setAssignedTo(initial?.assigned_to ? String(initial.assigned_to) : '');
    setAssignedIntern(initial?.assigned_intern ? String(initial.assigned_intern) : '');
    setItrPreparer(initial?.itr_preparer ? String(initial.itr_preparer) : '');
  }, [open, initial]);

  const mut = useMutation({
    mutationFn: () => {
      const body = {
        name,
        entity_type: entityType,
        registered_address: address || null,
        nature_of_activity: activity || null,
        pan: pan || null,
        incorporation_date: incDate || null,
        cin: cin || null,
        website: website || null,
        gst_registered: gstReg,
        gstin: gstReg ? gstin : null,
        gst_reg_date: gstReg ? gstDate : null,
        gst_scheme: gstReg ? gstScheme : 'Monthly',
        status,
        left_reason: status === 'Left' ? leftReason : null,
        poc_name: pocName || null,
        poc_mobile: pocMobile || null,
        poc_email: pocEmail || null,
        poc_designation: pocDesig || null,
        referred_by: referredBy || null,
        kyc_status: kycStatus,
        assigned_to: assignedTo ? Number(assignedTo) : null,
        assigned_intern: assignedIntern ? Number(assignedIntern) : null,
        itr_preparer: itrPreparer ? Number(itrPreparer) : null,
      };
      return isEdit
        ? api(`/clients/${initial.id}`, { method: 'PATCH', body })
        : api<{ id: number }>('/clients', { method: 'POST', body });
    },
    onSuccess: (res: any) => {
      toast.success(isEdit ? 'Client updated' : 'Client created');
      qc.invalidateQueries({ queryKey: ['clients'] });
      if (isEdit) qc.invalidateQueries({ queryKey: ['client', String(initial.id)] });
      onSaved?.(isEdit ? initial.id : res.id);
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEdit ? `Edit client · ${initial.name}` : 'New client'}
      large
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={mut.isPending || !name.trim()} onClick={() => mut.mutate()}>
            {mut.isPending ? 'Saving…' : isEdit ? 'Save changes' : 'Create client'}
          </button>
        </>
      }
    >
      <div className="stack-sm">
        {!isEdit && (
          <div className="callout">
            <AutoMark label="auto lead code" /> Every client carries a permanent lead code. Creating directly generates an originating lead code automatically.
          </div>
        )}
        <div className="grid g2">
          <div className="field">
            <label className="req">Entity name</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label className="req">Entity type</label>
            <select className="input" value={entityType} onChange={(e) => setEntityType(e.target.value)}>
              {(meta?.entityTypes || []).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid g3">
          <div className="field">
            <label>PAN</label>
            <input className="input mono" maxLength={10} value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} placeholder="AABCE1234F" />
          </div>
          <div className="field">
            <label>CIN / LLPIN</label>
            <input className="input mono" value={cin} onChange={(e) => setCin(e.target.value.toUpperCase())} />
          </div>
          <div className="field">
            <label>Date of incorporation</label>
            <input className="input mono" type="date" value={incDate} onChange={(e) => setIncDate(e.target.value)} />
          </div>
        </div>

        <div className="grid g2">
          <div className="field">
            <label>Nature of activity</label>
            <input className="input" value={activity} onChange={(e) => setActivity(e.target.value)} />
          </div>
          <div className="field">
            <label>Website</label>
            <input className="input" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://..." />
          </div>
        </div>

        <div className="field">
          <label>Registered address</label>
          <textarea className="input" rows={2} value={address} onChange={(e) => setAddress(e.target.value)} />
        </div>

        <div className="panel" style={{ padding: 12 }}>
          <div className="stack-sm">
            <label className="check">
              <input type="checkbox" checked={gstReg} onChange={(e) => setGstReg(e.target.checked)} />
              <span>GST registered (GSTIN & registration date mandatory if Yes)</span>
            </label>
            {gstReg && (
              <div className="grid g3">
                <div className="field">
                  <label className="req">GSTIN</label>
                  <input className="input mono" maxLength={15} value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} />
                </div>
                <div className="field">
                  <label className="req">GST registration date</label>
                  <input className="input mono" type="date" value={gstDate} onChange={(e) => setGstDate(e.target.value)} />
                </div>
                <div className="field">
                  <label>GST scheme</label>
                  <select className="input" value={gstScheme} onChange={(e) => setGstScheme(e.target.value)}>
                    <option value="Monthly">Monthly</option>
                    <option value="QRMP">QRMP</option>
                    <option value="Composition">Composition</option>
                  </select>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="grid g4">
          <div className="field">
            <label>POC name</label>
            <input className="input" value={pocName} onChange={(e) => setPocName(e.target.value)} />
          </div>
          <div className="field">
            <label>POC mobile</label>
            <input className="input mono" value={pocMobile} onChange={(e) => setPocMobile(e.target.value)} />
          </div>
          <div className="field">
            <label>POC email</label>
            <input className="input" type="email" value={pocEmail} onChange={(e) => setPocEmail(e.target.value)} />
          </div>
          <div className="field">
            <label>POC designation</label>
            <input className="input" value={pocDesig} onChange={(e) => setPocDesig(e.target.value)} />
          </div>
        </div>

        <div className="grid g3">
          <div className="field">
            <label>Referred by</label>
            <select className="input" value={referredBy} onChange={(e) => setReferredBy(e.target.value)}>
              <option value="">—</option>
              {(meta?.referralSources || []).map((r) => (
                <option key={r.id} value={r.name}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>KYC status</label>
            <select className="input" value={kycStatus} onChange={(e) => setKycStatus(e.target.value)}>
              <option value="Pending">Pending</option>
              <option value="Partial">Partial</option>
              <option value="Completed">Completed</option>
            </select>
          </div>
          <div className="field">
            <label>Active status</label>
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="Active">Active</option>
              <option value="Left">Left</option>
            </select>
          </div>
        </div>

        {status === 'Left' && (
          <div className="field">
            <label className="req">Reason client left</label>
            <input className="input" value={leftReason} onChange={(e) => setLeftReason(e.target.value)} placeholder="Entered manually…" />
          </div>
        )}

        <div className="grid g3">
          <div className="field">
            <label>Assigned to</label>
            <select className="input" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
              <option value="">—</option>
              {(meta?.users || []).filter((u) => u.active).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Assigned intern</label>
            <select className="input" value={assignedIntern} onChange={(e) => setAssignedIntern(e.target.value)}>
              <option value="">—</option>
              {(meta?.users || []).filter((u) => u.active).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>ITR preparer</label>
            <select className="input" value={itrPreparer} onChange={(e) => setItrPreparer(e.target.value)}>
              <option value="">—</option>
              {(meta?.users || []).filter((u) => u.active).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
    </Modal>
  );
}
