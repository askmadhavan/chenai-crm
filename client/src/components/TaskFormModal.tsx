import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { ClientListRow, TaskTypeItem } from '../lib/types';
import { Modal } from './ui';

export function TaskFormModal({
  open,
  onClose,
  defaultClientId,
  defaultLeadId,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  defaultClientId?: number | null;
  defaultLeadId?: number | null;
  onCreated?: () => void;
}) {
  const { meta, user } = useAuth();
  const qc = useQueryClient();

  const [targetKind, setTargetKind] = useState<'client' | 'lead'>(defaultLeadId && !defaultClientId ? 'lead' : 'client');
  const [clientId, setClientId] = useState<string>(defaultClientId ? String(defaultClientId) : '');
  const [leadId, setLeadId] = useState<string>(defaultLeadId ? String(defaultLeadId) : '');
  const [taskTypeId, setTaskTypeId] = useState<string>('');
  const [assigneeId, setAssigneeId] = useState<string>(user ? String(user.id) : '');
  const [reportingToId, setReportingToId] = useState<string>('');
  const [status, setStatus] = useState<string>('Pending');
  const [dueDate, setDueDate] = useState<string>('');
  const [docsDate, setDocsDate] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [periodFy, setPeriodFy] = useState<string>(meta?.trackerFy || '');
  const [periodMonth, setPeriodMonth] = useState<string>(new Date().toISOString().slice(0, 7));
  const [gstNature, setGstNature] = useState<string>('Regular');
  const [srn, setSrn] = useState<string>('');
  const [completionValue, setCompletionValue] = useState<string>('');
  const [auditorFrom, setAuditorFrom] = useState<string>('');
  const [auditorTo, setAuditorTo] = useState<string>('');
  const [advancePaid, setAdvancePaid] = useState<boolean>(false);
  const [advanceAmount, setAdvanceAmount] = useState<string>('');
  const [advanceDate, setAdvanceDate] = useState<string>('');
  const [feeAmount, setFeeAmount] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    setTargetKind(defaultLeadId && !defaultClientId ? 'lead' : 'client');
    setClientId(defaultClientId ? String(defaultClientId) : '');
    setLeadId(defaultLeadId ? String(defaultLeadId) : '');
    setTaskTypeId('');
    setAssigneeId(user ? String(user.id) : '');
    setReportingToId('');
    setStatus('Pending');
    setDueDate('');
    setDocsDate('');
    setDescription('');
    setPeriodFy(meta?.trackerFy || '');
    setPeriodMonth(new Date().toISOString().slice(0, 7));
    setGstNature('Regular');
    setSrn('');
    setCompletionValue('');
    setAuditorFrom('');
    setAuditorTo('');
    setAdvancePaid(false);
    setAdvanceAmount('');
    setAdvanceDate('');
    setFeeAmount('');
  }, [open, defaultClientId, defaultLeadId, user, meta?.trackerFy]);

  const clientsQ = useQuery({
    queryKey: ['clients', 'picker'],
    queryFn: () => api<{ rows: ClientListRow[] }>('/clients'),
    enabled: open && !defaultClientId && !defaultLeadId,
    staleTime: 60_000,
  });

  const leadsQ = useQuery({
    queryKey: ['leads', 'picker'],
    queryFn: () => api<{ rows: { id: number; name: string; lead_code: string; status: string }[] }>('/leads'),
    enabled: open && !defaultClientId && !defaultLeadId && targetKind === 'lead',
    staleTime: 60_000,
  });

  const selectedType = meta?.taskTypes.find((t) => String(t.id) === taskTypeId);
  const compDef =
    selectedType?.auto_kind === 'compliance'
      ? meta?.complianceItems.find((i) => i.key === selectedType.auto_target)
      : undefined;

  const createMut = useMutation({
    mutationFn: () =>
      api('/tasks', {
        method: 'POST',
        body: {
          client_id: targetKind === 'client' && clientId ? Number(clientId) : null,
          lead_id: targetKind === 'lead' && leadId ? Number(leadId) : null,
          task_type_id: taskTypeId ? Number(taskTypeId) : null,
          assignee_id: assigneeId ? Number(assigneeId) : null,
          reporting_to_id: reportingToId ? Number(reportingToId) : null,
          status,
          due_date: dueDate || null,
          docs_received_date: docsDate || null,
          description: description || null,
          period_fy: periodFy || null,
          period_month: selectedType?.auto_kind === 'gst' ? periodMonth : null,
          gst_nature: selectedType?.auto_kind === 'gst' ? gstNature : null,
          srn: srn || null,
          completion_value: completionValue || null,
          auditor_period_from: auditorFrom || null,
          auditor_period_to: auditorTo || null,
          advance_paid: advancePaid,
          advance_amount: advancePaid && advanceAmount ? Number(advanceAmount) : null,
          advance_date: advancePaid && advanceDate ? advanceDate : null,
          fee_amount: feeAmount ? Number(feeAmount) : null,
        },
      }),
    onSuccess: (res: any) => {
      toast.success(`Task ${res.task.reference_no} created`);
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
      if (clientId) qc.invalidateQueries({ queryKey: ['client', clientId] });
      if (leadId) qc.invalidateQueries({ queryKey: ['lead', leadId] });
      onCreated?.();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const groupedTypes = (meta?.taskTypes || [])
    .filter((t) => t.active)
    .reduce<Record<string, TaskTypeItem[]>>((acc, t) => {
      (acc[t.category] ||= []).push(t);
      return acc;
    }, {});

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New task"
      large
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={createMut.isPending}
            onClick={() => createMut.mutate()}
          >
            {createMut.isPending ? 'Creating…' : 'Create task'}
          </button>
        </>
      }
    >
      <form
        className="stack-sm"
        onSubmit={(e) => {
          e.preventDefault();
          createMut.mutate();
        }}
      >
        {!defaultClientId && !defaultLeadId && (
          <div className="grid g2">
            <div className="field">
              <label>For</label>
              <div className="seg">
                <button type="button" aria-pressed={targetKind === 'client'} onClick={() => setTargetKind('client')}>
                  Client entity
                </button>
                <button type="button" aria-pressed={targetKind === 'lead'} onClick={() => setTargetKind('lead')}>
                  Individual lead
                </button>
              </div>
            </div>
            {targetKind === 'client' ? (
              <div className="field">
                <label className="req">Client</label>
                <select className="input" value={clientId} onChange={(e) => setClientId(e.target.value)} required>
                  <option value="">Select client…</option>
                  {(clientsQ.data?.rows || []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.lead_code})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="field">
                <label className="req">Lead</label>
                <select className="input" value={leadId} onChange={(e) => setLeadId(e.target.value)} required>
                  <option value="">Select lead…</option>
                  {(leadsQ.data?.rows || []).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({l.lead_code})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        <div className="grid g2">
          <div className="field">
            <label className="req">Nature of work</label>
            <select className="input" value={taskTypeId} onChange={(e) => setTaskTypeId(e.target.value)} required>
              <option value="">Select nature of work…</option>
              {Object.entries(groupedTypes).map(([cat, list]) => (
                <optgroup key={cat} label={cat}>
                  {list.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="req">Status</label>
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
              {(meta?.taskStatuses || []).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid g2">
          <div className="field">
            <label className="req">Assigned to</label>
            <select className="input" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} required>
              <option value="">Select staff…</option>
              {(meta?.users || [])
                .filter((u) => u.active)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </div>

          <div className="field">
            <label>Reporting to</label>
            <select className="input" value={reportingToId} onChange={(e) => setReportingToId(e.target.value)}>
              <option value="">—</option>
              {(meta?.users || [])
                .filter((u) => u.active)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </div>
        </div>

        <div className="grid g3">
          <div className="field">
            <label>Due date</label>
            <input className="input mono" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </div>
          <div className="field">
            <label>Date docs received</label>
            <input className="input mono" type="date" value={docsDate} onChange={(e) => setDocsDate(e.target.value)} />
          </div>
          <div className="field">
            <label>Fee amount (₹)</label>
            <input
              className="input mono"
              type="number"
              min="0"
              step="1"
              value={feeAmount}
              onChange={(e) => setFeeAmount(e.target.value)}
              placeholder="0"
            />
          </div>
        </div>

        {(selectedType?.auto_kind === 'compliance' || selectedType?.category === 'Annual compliance') && (
          <div className="grid g3">
            <div className="field">
              <label>Financial year</label>
              <select className="input mono" value={periodFy} onChange={(e) => setPeriodFy(e.target.value)}>
                {(meta?.fyList || []).map((f) => (
                  <option key={f} value={f}>
                    FY {f}
                  </option>
                ))}
              </select>
            </div>
            {compDef && (
              <div className="field">
                <label>Completion status value</label>
                <select className="input" value={completionValue} onChange={(e) => setCompletionValue(e.target.value)}>
                  <option value="">Default ({selectedType?.auto_value})</option>
                  {compDef.values.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {selectedType?.auto_target?.startsWith('adt1') && (
              <div className="field">
                <label>SRN</label>
                <input className="input mono" value={srn} onChange={(e) => setSrn(e.target.value)} placeholder="AB1234567" />
              </div>
            )}
          </div>
        )}

        {selectedType?.auto_target?.startsWith('adt1') && (
          <div className="grid g2">
            <div className="field">
              <label>Auditor period from</label>
              <input className="input mono" type="date" value={auditorFrom} onChange={(e) => setAuditorFrom(e.target.value)} />
            </div>
            <div className="field">
              <label>Auditor period to</label>
              <input className="input mono" type="date" value={auditorTo} onChange={(e) => setAuditorTo(e.target.value)} />
            </div>
          </div>
        )}

        {selectedType?.auto_kind === 'gst' && (
          <div className="grid g2">
            <div className="field">
              <label className="req">GST return period (month)</label>
              <input
                className="input mono"
                type="month"
                value={periodMonth}
                onChange={(e) => setPeriodMonth(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Return type (Nil / Regular)</label>
              <select className="input" value={gstNature} onChange={(e) => setGstNature(e.target.value)}>
                {(meta?.gstNatures || ['Nil', 'Regular']).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        <div className="panel" style={{ padding: 12 }}>
          <div className="row wrap">
            <label className="check">
              <input type="checkbox" checked={advancePaid} onChange={(e) => setAdvancePaid(e.target.checked)} />
              <span>Advance paid</span>
            </label>
            {advancePaid && (
              <>
                <input
                  className="input sm mono"
                  style={{ width: 140 }}
                  type="number"
                  min="1"
                  placeholder="Amount ₹"
                  value={advanceAmount}
                  onChange={(e) => setAdvanceAmount(e.target.value)}
                />
                <input
                  className="input sm mono"
                  style={{ width: 150 }}
                  type="date"
                  value={advanceDate}
                  onChange={(e) => setAdvanceDate(e.target.value)}
                />
              </>
            )}
          </div>
        </div>

        <div className="field">
          <label>Brief description</label>
          <textarea
            className="input"
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Scope, pending items, or instructions…"
          />
        </div>
      </form>
    </Modal>
  );
}
