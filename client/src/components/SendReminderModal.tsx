import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { ChannelRecord, TemplateRecord } from '../lib/types';
import { Modal } from './ui';

export interface SendReminderTarget {
  clientId?: number | null;
  leadId?: number | null;
  taskId?: number | null;
  clientName?: string | null;
  leadCode?: string | null;
  defaultChannel?: 'whatsapp' | 'email';
  defaultReminderType?: string;
}

export function SendReminderModal({
  target,
  onClose,
  onSent,
}: {
  target: SendReminderTarget | null;
  onClose: () => void;
  onSent?: () => void;
}) {
  const { meta } = useAuth();
  const qc = useQueryClient();
  const [channel, setChannel] = useState<'whatsapp' | 'email'>(target?.defaultChannel || 'whatsapp');
  const [channelId, setChannelId] = useState<string>('');
  const [templateId, setTemplateId] = useState<string>('');
  const [reminderType, setReminderType] = useState<string>(target?.defaultReminderType || 'Pending documents');
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [customEdited, setCustomEdited] = useState(false);

  const tplQ = useQuery({
    queryKey: ['reminders', 'templates'],
    queryFn: () => api<{ rows: TemplateRecord[] }>('/reminders/templates'),
    enabled: !!target,
  });

  const chQ = useQuery({
    queryKey: ['reminders', 'channels'],
    queryFn: () => api<{ rows: ChannelRecord[] }>('/reminders/channels'),
    enabled: !!target,
  });

  useEffect(() => {
    if (!target) return;
    setChannel(target.defaultChannel || 'whatsapp');
    setChannelId('');
    setTemplateId('');
    setReminderType(target.defaultReminderType || 'Pending documents');
    setTo('');
    setSubject('');
    setBody('');
    setCustomEdited(false);
  }, [target]);

  const templates = (tplQ.data?.rows || []).filter((t) => t.active && t.channel === channel);
  const channels = (chQ.data?.rows || []).filter((c) => c.active && c.send_reminders && c.kind === channel);

  // Pick a matching default template when channel/templates load
  useEffect(() => {
    if (!target || !templates.length) return;
    if (templateId && templates.some((t) => String(t.id) === templateId)) return;
    const match = templates.find((t) => t.reminder_type === reminderType) || templates[0];
    if (match) setTemplateId(String(match.id));
  }, [target, channel, templates, reminderType, templateId]);

  // Preview rendered template and recipients whenever selection changes
  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    api<{
      body: string;
      subject: string;
      recipients: { mobile: string | null; email: string | null };
    }>('/reminders/preview', {
      method: 'POST',
      body: {
        template_id: templateId ? Number(templateId) : null,
        client_id: target.clientId ?? null,
        task_id: target.taskId ?? null,
        lead_id: target.leadId ?? null,
      },
    })
      .then((res) => {
        if (cancelled) return;
        const rc = channel === 'whatsapp' ? res.recipients.mobile : res.recipients.email;
        setTo((prev) => prev || rc || '');
        if (!customEdited) {
          setBody(res.body || '');
          setSubject(res.subject || '');
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [target, templateId, channel, customEdited]);

  const sendMut = useMutation({
    mutationFn: () =>
      api('/reminders/send', {
        method: 'POST',
        body: {
          channel,
          channel_id: channelId ? Number(channelId) : null,
          template_id: templateId ? Number(templateId) : null,
          client_id: target?.clientId ?? null,
          task_id: target?.taskId ?? null,
          lead_id: target?.leadId ?? null,
          reminder_type: reminderType,
          to: to.trim() || null,
          subject: channel === 'email' ? subject : null,
          body,
        },
      }),
    onSuccess: (res: any) => {
      toast.success(
        res.status === 'simulated'
          ? `Reminder logged as simulated to ${res.to}`
          : res.status === 'sent'
            ? `Reminder sent to ${res.to}`
            : `Reminder failed: ${res.error || 'unknown error'}`,
      );
      qc.invalidateQueries({ queryKey: ['reminders'] });
      if (target?.clientId) qc.invalidateQueries({ queryKey: ['client', String(target.clientId)] });
      if (target?.taskId) qc.invalidateQueries({ queryKey: ['task', target.taskId] });
      if (target?.leadId) qc.invalidateQueries({ queryKey: ['lead', String(target.leadId)] });
      onSent?.();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!target) return null;

  return (
    <Modal
      open={!!target}
      onClose={onClose}
      title={
        <span>
          Send reminder {target.clientName ? `· ${target.clientName}` : ''}{' '}
          {target.leadCode && <span className="code">{target.leadCode}</span>}
        </span>
      }
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={sendMut.isPending || !body.trim() || !to.trim()}
            onClick={() => sendMut.mutate()}
          >
            <Send size={14} strokeWidth={1.5} />
            <span>{sendMut.isPending ? 'Sending…' : 'Send reminder'}</span>
          </button>
        </>
      }
    >
      <div className="stack-sm">
        <div className="grid g2">
          <div className="field">
            <label>Channel</label>
            <div className="seg">
              <button
                type="button"
                aria-pressed={channel === 'whatsapp'}
                onClick={() => {
                  setChannel('whatsapp');
                  setTemplateId('');
                  setTo('');
                  setCustomEdited(false);
                }}
              >
                WhatsApp
              </button>
              <button
                type="button"
                aria-pressed={channel === 'email'}
                onClick={() => {
                  setChannel('email');
                  setTemplateId('');
                  setTo('');
                  setCustomEdited(false);
                }}
              >
                Email
              </button>
            </div>
          </div>

          <div className="field">
            <label>Reminder type</label>
            <select
              className="input"
              value={reminderType}
              onChange={(e) => {
                setReminderType(e.target.value);
                setTemplateId('');
                setCustomEdited(false);
              }}
            >
              {(meta?.reminderTypes || []).map((rt) => (
                <option key={rt} value={rt}>
                  {rt}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid g2">
          <div className="field">
            <label>Template</label>
            <select
              className="input"
              value={templateId}
              onChange={(e) => {
                setTemplateId(e.target.value);
                setCustomEdited(false);
              }}
            >
              <option value="">Custom message</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Sender account</label>
            <select className="input" value={channelId} onChange={(e) => setChannelId(e.target.value)}>
              <option value="">Default ({channels[0]?.label || 'Simulated'})</option>
              {channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label} ({c.address})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="field">
          <label className="req">{channel === 'whatsapp' ? 'Recipient mobile' : 'Recipient email'}</label>
          <input
            className="input mono"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder={channel === 'whatsapp' ? '9876543210' : 'client@example.com'}
          />
        </div>

        {channel === 'email' && (
          <div className="field">
            <label>Subject</label>
            <input
              className="input"
              value={subject}
              onChange={(e) => {
                setCustomEdited(true);
                setSubject(e.target.value);
              }}
            />
          </div>
        )}

        <div className="field">
          <label className="req">Message</label>
          <textarea
            className="input"
            rows={5}
            value={body}
            onChange={(e) => {
              setCustomEdited(true);
              setBody(e.target.value);
            }}
          />
          <span className="hint">
            Variables are already rendered from the client/task record. If no live channel credentials are active or messaging is in simulate mode, this reminder is recorded as simulated.
          </span>
        </div>
      </div>
    </Modal>
  );
}
