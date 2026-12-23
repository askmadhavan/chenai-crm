import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtDateTime, fmtMoney } from '../lib/format';
import type { FollowupEntry, HistoryEntry, ReminderRecord, TaskRecord } from '../lib/types';
import { AutoMark, Drawer, ErrorBox, LoadingTable, StatusPill } from './ui';
import { SendReminderModal, type SendReminderTarget } from './SendReminderModal';
import { TimeLog } from './Platform';

interface TaskDetailResponse {
  task: TaskRecord;
  history: HistoryEntry[];
  reminders: ReminderRecord[];
  followups: FollowupEntry[];
  invoice: { id: number; invoice_no: string; status: string; total: number; amount_paid: number } | null;
}

export function TaskDrawer({
  taskId,
  onClose,
}: {
  taskId: number | null;
  onClose: () => void;
}) {
  const { meta, can } = useAuth();
  const qc = useQueryClient();
  const [remTarget, setRemTarget] = useState<SendReminderTarget | null>(null);
  const [followupNote, setFollowupNote] = useState('');
  const [reassignNote, setReassignNote] = useState('');

  // local form state synced with fetched task
  const [status, setStatus] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [reportingToId, setReportingToId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [docsDate, setDocsDate] = useState('');
  const [description, setDescription] = useState('');
  const [advancePaid, setAdvancePaid] = useState(false);
  const [advanceAmount, setAdvanceAmount] = useState('');
  const [advanceDate, setAdvanceDate] = useState('');
  const [feeAmount, setFeeAmount] = useState('');
  const [periodFy, setPeriodFy] = useState('');
  const [periodMonth, setPeriodMonth] = useState('');
  const [gstNature, setGstNature] = useState('');
  const [srn, setSrn] = useState('');
  const [completionValue, setCompletionValue] = useState('');

  // payment fields
  const [paymentStatus, setPaymentStatus] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceAmount, setInvoiceAmount] = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [txnDate, setTxnDate] = useState('');
  const [txnId, setTxnId] = useState('');

  const q = useQuery({
    queryKey: ['task', taskId],
    queryFn: () => api<TaskDetailResponse>(`/tasks/${taskId}`),
    enabled: !!taskId,
  });

  const t = q.data?.task;
  const invoice = q.data?.invoice ?? null;

  useEffect(() => {
    if (!t) return;
    setStatus(t.status || 'Pending');
    setAssigneeId(t.assignee_id ? String(t.assignee_id) : '');
    setReportingToId(t.reporting_to_id ? String(t.reporting_to_id) : '');
    setDueDate(t.due_date || '');
    setDocsDate(t.docs_received_date || '');
    setDescription(t.description || '');
    setAdvancePaid(!!t.advance_paid);
    setAdvanceAmount(t.advance_amount != null ? String(t.advance_amount) : '');
    setAdvanceDate(t.advance_date || '');
    setFeeAmount(t.fee_amount != null ? String(t.fee_amount) : '');
    setPeriodFy(t.period_fy || '');
    setPeriodMonth(t.period_month || '');
    setGstNature(t.gst_nature || '');
    setSrn(t.srn || '');
    setCompletionValue(t.completion_value || '');
    setPaymentStatus(t.payment_status || '');
    setInvoiceNo(t.invoice_no || '');
    setInvoiceAmount(t.invoice_amount != null ? String(t.invoice_amount) : '');
    setInvoiceDate(t.invoice_date || '');
    setTxnDate(t.txn_date || '');
    setTxnId(t.txn_id || '');
    setReassignNote('');
  }, [t]);

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['task', taskId] });
    qc.invalidateQueries({ queryKey: ['tasks'] });
    qc.invalidateQueries({ queryKey: ['overview'] });
    qc.invalidateQueries({ queryKey: ['dashboards'] });
    if (t?.client_id) qc.invalidateQueries({ queryKey: ['client', String(t.client_id)] });
    if (t?.lead_id) qc.invalidateQueries({ queryKey: ['lead', String(t.lead_id)] });
  };

  const saveMut = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api(`/tasks/${taskId}`, { method: 'PATCH', body: payload }),
    onSuccess: () => {
      toast.success('Task updated');
      setReassignNote('');
      invalidateAll();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const followupMut = useMutation({
    mutationFn: () => api(`/tasks/${taskId}/followups`, { method: 'POST', body: { note: followupNote } }),
    onSuccess: () => {
      setFollowupNote('');
      toast.success('Follow-up logged');
      qc.invalidateQueries({ queryKey: ['task', taskId] });
      if (t?.client_id) qc.invalidateQueries({ queryKey: ['client', String(t.client_id)] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteMut = useMutation({
    mutationFn: () => api(`/tasks/${taskId}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Task deleted');
      invalidateAll();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const taskType = meta?.taskTypes.find((x) => x.id === t?.task_type_id);
  const compDef =
    taskType?.auto_kind === 'compliance'
      ? meta?.complianceItems.find((i) => i.key === taskType.auto_target)
      : undefined;

  const canEdit = can('edit');
  const canReassign = can('reassign');
  const canBilling = can('billing');

  const handleSaveGeneral = () => {
    const payload: Record<string, unknown> = {};
    if (canEdit) {
      payload.status = status;
      payload.due_date = dueDate || null;
      payload.docs_received_date = docsDate || null;
      payload.description = description || null;
      payload.advance_paid = advancePaid;
      payload.advance_amount = advancePaid && advanceAmount ? Number(advanceAmount) : null;
      payload.advance_date = advancePaid && advanceDate ? advanceDate : null;
      payload.fee_amount = feeAmount ? Number(feeAmount) : null;
      if (periodFy) payload.period_fy = periodFy;
      if (periodMonth) payload.period_month = periodMonth;
      if (gstNature) payload.gst_nature = gstNature;
      payload.srn = srn || null;
      payload.completion_value = completionValue || null;
      payload.reporting_to_id = reportingToId ? Number(reportingToId) : null;
    }
    if (canReassign && assigneeId && Number(assigneeId) !== t?.assignee_id) {
      payload.assignee_id = Number(assigneeId);
      if (reassignNote.trim()) payload.note = reassignNote.trim();
    }
    saveMut.mutate(payload);
  };

  const handleSaveBilling = () => {
    saveMut.mutate({
      payment_status: paymentStatus || undefined,
      invoice_no: invoiceNo || null,
      invoice_amount: invoiceAmount ? Number(invoiceAmount) : null,
      invoice_date: invoiceDate || null,
      txn_date: txnDate || null,
      txn_id: txnId || null,
    });
  };

  return (
    <>
      <Drawer
        open={!!taskId}
        onClose={onClose}
        title={
          <span className="row wrap">
            <span className="mono">{t?.reference_no || 'Task'}</span>
            {t?.nature_of_work && <span>· {t.nature_of_work}</span>}
          </span>
        }
        subtitle={
          t ? (
            <span className="row wrap">
              {t.lead_code && <span className="code">{t.lead_code}</span>}
              {t.client_id ? (
                <Link className="link" to={`/clients/${t.client_id}`} onClick={onClose}>
                  {t.client_name}
                </Link>
              ) : t.lead_id ? (
                <Link className="link" to={`/leads?open=${t.lead_id}`} onClick={onClose}>
                  {t.client_name} (Lead)
                </Link>
              ) : (
                <span>{t.client_name}</span>
              )}
              <span className="muted">· Created {fmtDate(t.created_at)}</span>
            </span>
          ) : undefined
        }
        footer={
          t && (
            <>
              {can('delete') && (
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => {
                    if (window.confirm(`Delete task ${t.reference_no}? This withdraws any auto-updated compliance/GST status.`)) {
                      deleteMut.mutate();
                    }
                  }}
                >
                  <Trash2 size={14} strokeWidth={1.5} />
                  <span>Delete</span>
                </button>
              )}
              <div className="spacer" />
              {can('send_reminders') && (
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    setRemTarget({
                      clientId: t.client_id,
                      leadId: t.lead_id,
                      taskId: t.id,
                      clientName: t.client_name,
                      leadCode: t.lead_code,
                      defaultReminderType:
                        t.payment_status === 'Invoice shared – payment pending'
                          ? 'Payment due'
                          : t.status === 'Docs not received'
                            ? 'Pending documents'
                            : 'Task follow-up',
                    })
                  }
                >
                  <Bell size={14} strokeWidth={1.5} />
                  <span>Send reminder</span>
                </button>
              )}
              <button type="button" className="btn" onClick={onClose}>
                Close
              </button>
            </>
          )
        }
      >
        {q.isLoading && <LoadingTable cols={3} rows={6} />}
        {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
        {t && (
          <div className="stack">
            {/* Guided Task-to-Payment Stepper */}
            <div className="stepper">
              <span className="step-item done">
                <span className="step-dot">1</span>
                <span>Assigned</span>
              </span>
              <span className="step-sep">→</span>
              <span className={`step-item ${t.status === 'Completed' ? 'done' : 'current'}`}>
                <span className="step-dot">2</span>
                <span>{t.status === 'Completed' ? 'Completed' : t.status}</span>
              </span>
              <span className="step-sep">→</span>
              <span className={`step-item ${t.payment_status && t.payment_status !== 'Invoice not shared' ? 'done' : t.status === 'Completed' ? 'current' : ''}`}>
                <span className="step-dot">3</span>
                <span>Invoice shared</span>
              </span>
              <span className="step-sep">→</span>
              <span className={`step-item ${t.payment_status === 'Payment done' ? 'done' : t.payment_status === 'Invoice shared – payment pending' ? 'current' : ''}`}>
                <span className="step-dot">4</span>
                <span>Payment done</span>
              </span>
            </div>

            {/* Work & Assignment */}
            <section className="stack-sm">
              <div className="row wrap">
                <h3>Work & assignment</h3>
                <div className="spacer" />
                <StatusPill value={t.status} />
                {t.payment_status && <StatusPill value={t.payment_status} auto={t.payment_status === 'Invoice not shared'} />}
              </div>

              <div className="grid g2">
                <div className="field">
                  <label>Task status</label>
                  <select className="input" disabled={!canEdit} value={status} onChange={(e) => setStatus(e.target.value)}>
                    {(meta?.taskStatuses || []).map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label>Assigned to (Handled by)</label>
                  <select
                    className="input"
                    disabled={!canReassign}
                    value={assigneeId}
                    onChange={(e) => setAssigneeId(e.target.value)}
                  >
                    {(meta?.users || [])
                      .filter((u) => u.active || String(u.id) === assigneeId)
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              {Number(assigneeId) !== t.assignee_id && (
                <div className="field">
                  <label>Reassignment note (recorded in history)</label>
                  <input
                    className="input"
                    value={reassignNote}
                    onChange={(e) => setReassignNote(e.target.value)}
                    placeholder="Reason for reassigning…"
                  />
                </div>
              )}

              <div className="grid g3">
                <div className="field">
                  <label>Reporting to</label>
                  <select
                    className="input"
                    disabled={!canEdit && !canReassign}
                    value={reportingToId}
                    onChange={(e) => setReportingToId(e.target.value)}
                  >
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
                <div className="field">
                  <label>Due date</label>
                  <input className="input mono" type="date" disabled={!canEdit} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                </div>
                <div className="field">
                  <label>Date docs received</label>
                  <input className="input mono" type="date" disabled={!canEdit} value={docsDate} onChange={(e) => setDocsDate(e.target.value)} />
                </div>
              </div>

              {(taskType?.auto_kind === 'compliance' || taskType?.category === 'Annual compliance') && (
                <div className="grid g3">
                  <div className="field">
                    <label>Financial year</label>
                    <select className="input mono" disabled={!canEdit} value={periodFy} onChange={(e) => setPeriodFy(e.target.value)}>
                      <option value="">—</option>
                      {(meta?.fyList || []).map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </div>
                  {compDef && (
                    <div className="field">
                      <label>Compliance value on completion</label>
                      <select className="input" disabled={!canEdit} value={completionValue} onChange={(e) => setCompletionValue(e.target.value)}>
                        <option value="">Default ({taskType?.auto_value})</option>
                        {compDef.values.map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  {taskType?.auto_target?.startsWith('adt1') && (
                    <div className="field">
                      <label>SRN</label>
                      <input className="input mono" disabled={!canEdit} value={srn} onChange={(e) => setSrn(e.target.value)} />
                    </div>
                  )}
                </div>
              )}

              {taskType?.auto_kind === 'gst' && (
                <div className="grid g2">
                  <div className="field">
                    <label>GST return month</label>
                    <input className="input mono" type="month" disabled={!canEdit} value={periodMonth} onChange={(e) => setPeriodMonth(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>GST nature</label>
                    <select className="input" disabled={!canEdit} value={gstNature} onChange={(e) => setGstNature(e.target.value)}>
                      <option value="">—</option>
                      {(meta?.gstNatures || []).map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div className="grid g2">
                <div className="field">
                  <label>Fee amount (₹)</label>
                  <input className="input mono" type="number" disabled={!canEdit} value={feeAmount} onChange={(e) => setFeeAmount(e.target.value)} />
                </div>
                <div className="field">
                  <label>Advance</label>
                  <div className="row">
                    <label className="check">
                      <input type="checkbox" disabled={!canEdit} checked={advancePaid} onChange={(e) => setAdvancePaid(e.target.checked)} />
                      <span>Paid</span>
                    </label>
                    {advancePaid && (
                      <>
                        <input
                          className="input sm mono"
                          type="number"
                          placeholder="₹"
                          disabled={!canEdit}
                          value={advanceAmount}
                          onChange={(e) => setAdvanceAmount(e.target.value)}
                        />
                        <input
                          className="input sm mono"
                          type="date"
                          disabled={!canEdit}
                          value={advanceDate}
                          onChange={(e) => setAdvanceDate(e.target.value)}
                        />
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="field">
                <label>Brief description</label>
                <textarea className="input" rows={2} disabled={!canEdit} value={description} onChange={(e) => setDescription(e.target.value)} />
              </div>

              {(canEdit || canReassign) && (
                <div className="row">
                  <button type="button" className="btn primary sm" disabled={saveMut.isPending} onClick={handleSaveGeneral}>
                    {saveMut.isPending ? 'Saving…' : 'Save changes'}
                  </button>
                  {taskType?.auto_kind && (
                    <span className="small muted">
                      <AutoMark label="auto-cascade" /> Completing this task updates {taskType.auto_kind} ({taskType.auto_target}).
                    </span>
                  )}
                </div>
              )}
            </section>

            <hr className="sep" />

            {/* Payment & Billing (5.4) */}
            <section className="stack-sm">
              <div className="row">
                <h3>Payment status</h3>
                <AutoMark label="auto-activated on completion" />
              </div>
              {t.status !== 'Completed' ? (
                <div className="callout">
                  Payment status activates automatically when task status is set to <strong>Completed</strong> and defaults to <strong>Invoice not shared</strong>.
                </div>
              ) : invoice ? (
                <div className="callout">
                  Billed on invoice{' '}
                  <Link className="mono" to={`/billing?invoice=${invoice.id}`}>
                    {invoice.invoice_no}
                  </Link>{' '}
                  ({invoice.status.toLowerCase()}). Payments are recorded against the invoice in Billing, and this task updates automatically.
                </div>
              ) : (
                <div className="stack-sm">
                  {canBilling && (
                    <div className="callout small">
                      Not on an invoice yet.{' '}
                      <Link to={`/billing?tab=unbilled`}>Create a GST invoice in Billing</Link>, or record a payment manually below.
                    </div>
                  )}
                  <div className="grid g2">
                    <div className="field">
                      <label>Payment stage</label>
                      <select
                        className="input"
                        disabled={!canBilling}
                        value={paymentStatus || 'Invoice not shared'}
                        onChange={(e) => setPaymentStatus(e.target.value)}
                      >
                        {(meta?.paymentStatuses || []).map((ps) => (
                          <option key={ps} value={ps}>
                            {ps}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label>Invoice number</label>
                      <input className="input mono" disabled={!canBilling} value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} placeholder="INV-..." />
                    </div>
                  </div>
                  <div className="grid g2">
                    <div className="field">
                      <label>Invoice amount (₹)</label>
                      <input className="input mono" type="number" disabled={!canBilling} value={invoiceAmount} onChange={(e) => setInvoiceAmount(e.target.value)} />
                    </div>
                    <div className="field">
                      <label>Invoice date</label>
                      <input className="input mono" type="date" disabled={!canBilling} value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
                    </div>
                  </div>
                  <div className="grid g2">
                    <div className="field">
                      <label className={paymentStatus === 'Payment done' ? 'req' : ''}>Transaction date</label>
                      <input className="input mono" type="date" disabled={!canBilling} value={txnDate} onChange={(e) => setTxnDate(e.target.value)} />
                    </div>
                    <div className="field">
                      <label className={paymentStatus === 'Payment done' ? 'req' : ''}>Transaction ID / UTR</label>
                      <input className="input mono" disabled={!canBilling} value={txnId} onChange={(e) => setTxnId(e.target.value)} placeholder="UTR / reference" />
                    </div>
                  </div>
                  {canBilling && (
                    <div>
                      <button type="button" className="btn primary sm" disabled={saveMut.isPending} onClick={handleSaveBilling}>
                        Update payment
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>

            <hr className="sep" />

            <TimeLog taskId={t.id} />

            <hr className="sep" />

            {/* Dated follow-ups */}
            <section className="stack-sm">
              <h3>Follow-up log</h3>
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (followupNote.trim()) followupMut.mutate();
                }}
              >
                <input
                  className="input"
                  value={followupNote}
                  onChange={(e) => setFollowupNote(e.target.value)}
                  placeholder="Add dated follow-up note…"
                />
                <button type="submit" className="btn sm" disabled={!followupNote.trim() || followupMut.isPending}>
                  Add note
                </button>
              </form>
              {q.data?.followups?.length ? (
                <ul className="timeline">
                  {q.data.followups.map((f) => (
                    <li key={f.id}>
                      <time>{fmtDate(f.at)}</time>
                      <div>
                        <div>{f.note}</div>
                        <div className="small muted">{f.user_name || 'System'}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="small muted">No follow-up notes yet.</div>
              )}
            </section>

            <hr className="sep" />

            {/* Reminders sent */}
            <section className="stack-sm">
              <h3>Reminders sent ({q.data?.reminders?.length || 0})</h3>
              {q.data?.reminders?.length ? (
                <ul className="timeline">
                  {q.data.reminders.map((r) => (
                    <li key={r.id}>
                      <time>{fmtDateTime(r.sent_at)}</time>
                      <div>
                        <div className="row wrap">
                          <span className="pill">{r.channel}</span>
                          <StatusPill value={r.status} />
                          <span className="mono small">{r.recipient}</span>
                        </div>
                        <div className="small muted" style={{ marginTop: 4 }}>
                          {r.body}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="small muted">No reminders sent for this task.</div>
              )}
            </section>

            <hr className="sep" />

            {/* History */}
            <section className="stack-sm">
              <h3>Status & reassignment history</h3>
              <ul className="timeline">
                {(q.data?.history || []).map((h) => (
                  <li key={h.id}>
                    <time>{fmtDateTime(h.at)}</time>
                    <div>
                      <div>
                        <strong>{h.field}</strong>:{' '}
                        {h.old_value ? (
                          <>
                            <span className="muted">{h.old_value}</span> →{' '}
                          </>
                        ) : null}
                        <span>{h.new_value ?? '—'}</span>
                      </div>
                      {(h.note || h.user_name) && (
                        <div className="small muted">
                          {h.user_name || 'Auto'}
                          {h.note ? ` · ${h.note}` : ''}
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {t.advance_paid ? (
                <div className="small muted">
                  Advance recorded: {fmtMoney(t.advance_amount)} on {fmtDate(t.advance_date)}
                </div>
              ) : null}
            </section>
          </div>
        )}
      </Drawer>

      <SendReminderModal target={remTarget} onClose={() => setRemTarget(null)} />
    </>
  );
}
