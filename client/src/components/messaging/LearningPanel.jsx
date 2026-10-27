import { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, Lightbulb, RefreshCw, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DataTable, Loading, Metric, MetricRow, Panel, PanelHeader, Td, Th } from '@/components/shell';
import { api } from '@/lib/api';

/**
 * The learning loop: what the messages already sent show (delivered, read, replied within 48 hours) by
 * template, hour and channel, and the changes code suggests. A suggestion changes nothing until a person
 * accepts it. The scheduler refreshes the findings daily (Settings → Automation → Learn from messaging results).
 */

const pct = (value) => `${Math.round((value ?? 0) * 1000) / 10}%`;

export function LearningPanel({ siteId, onDraftTemplate }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.messagingLearning(siteId));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [siteId]);

  useEffect(() => {
    load();
  }, [load]);

  const decide = async (finding, accept) => {
    setBusy(finding.id);
    try {
      if (accept) await api.acceptMessagingFinding(siteId, finding.id);
      else await api.dismissMessagingFinding(siteId, finding.id);
      if (accept && finding.proposal?.action === 'draft-template') onDraftTemplate?.(finding.proposal.value);
      toast.success(accept ? (finding.proposal?.action === 'set-hours' ? 'Sending hours changed.' : 'Accepted.') : 'Dismissed.');
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  if (!data) return <Panel><Loading label="Loading what the results show…" inset /></Panel>;
  const { stats, open, decided, minSent } = data;
  const templates = Object.entries(stats.templates).filter(([key]) => !key.endsWith(':reply')).sort((a, b) => b[1].sent - a[1].sent);
  const blocks = Object.entries(stats.blocks).filter(([, b]) => b.sent > 0);

  return (
    <div className="space-y-4">
      <MetricRow>
        <Metric label="Messages measured" value={stats.overall.sent} hint="Sent to customers (advisor alerts left out)" info={null} />
        <Metric label="Delivered" value={pct(stats.overall.deliveredRate)} info={null} />
        <Metric label="Read" value={pct(stats.overall.readRate)} hint="WhatsApp read receipts" info={null} />
        <Metric label="Replied" value={pct(stats.overall.replyRate)} hint="A message back within 48 hours" info={null} />
      </MetricRow>

      <Panel>
        <PanelHeader
          title="Suggestions"
          info={`Code compares templates, hours and channels once each has at least ${minSent} messages, and suggests a change only on a clear gap. Nothing changes until you accept it.`}
          description={open.length ? `${open.length} to decide` : null}
          actions={
            <Button size="sm" variant="ghost" onClick={load} disabled={loading} aria-label="Refresh">
              {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            </Button>
          }
        />
        {!open.length ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">
            {stats.overall.sent < minSent ? `Suggestions start once ${minSent} messages have gone out (${stats.overall.sent} so far).` : 'Nothing to change right now. The findings are refreshed every day.'}
          </p>
        ) : (
          <ul className="divide-y">
            {open.map((finding) => (
              <li key={finding.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                <p className="flex min-w-0 flex-1 items-start gap-2 text-[13px] [overflow-wrap:anywhere]">
                  <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                  {finding.words}
                </p>
                <div className="flex shrink-0 gap-1.5">
                  {finding.proposal && (
                    <Button size="sm" needs="manage" onClick={() => decide(finding, true)} disabled={busy != null}>
                      {busy === finding.id ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} {finding.proposal.action === 'set-hours' ? 'Change the hours' : 'Draft a new version'}
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" needs="write" onClick={() => decide(finding, false)} disabled={busy != null} aria-label="Dismiss">
                    <X className="size-3.5" /> {finding.proposal ? 'Dismiss' : 'Noted'}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {templates.length > 0 && (
        <Panel>
          <PanelHeader title="By template" info={null} />
          <DataTable>
            <thead>
              <tr>
                <Th>Template</Th>
                <Th numeric>Sent</Th>
                <Th numeric>Delivered</Th>
                <Th numeric>Read</Th>
                <Th numeric>Replied</Th>
              </tr>
            </thead>
            <tbody>
              {templates.map(([key, b]) => {
                const [channel, name] = key.split(':');
                return (
                  <tr key={key}>
                    <Td className="[overflow-wrap:anywhere]">
                      {name} <span className="text-xs text-muted-foreground">{channel === 'sms' ? 'SMS' : 'WhatsApp'}</span>
                    </Td>
                    <Td numeric>{b.sent}</Td>
                    <Td numeric>{pct(b.deliveredRate)}</Td>
                    <Td numeric>{channel === 'sms' ? '—' : pct(b.readRate)}</Td>
                    <Td numeric>{pct(b.replyRate)}</Td>
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        </Panel>
      )}

      {blocks.length > 0 && (
        <Panel>
          <PanelHeader title="By hour sent" info="In the brand's time zone." />
          <DataTable>
            <thead>
              <tr>
                <Th>Hours</Th>
                <Th numeric>Sent</Th>
                <Th numeric>Replied</Th>
              </tr>
            </thead>
            <tbody>
              {blocks.map(([from, b]) => (
                <tr key={from}>
                  <Td>{`${from}:00–${Number(from) + 2}:00`}</Td>
                  <Td numeric>{b.sent}</Td>
                  <Td numeric>{pct(b.replyRate)}</Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Panel>
      )}

      {decided.length > 0 && (
        <Panel>
          <PanelHeader title="Decided" info={null} />
          <ul className="divide-y">
            {decided.map((finding) => (
              <li key={finding.id} className="px-4 py-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                <span className="font-medium text-foreground">{finding.status === 'accepted' ? 'Accepted' : 'Dismissed'}</span>
                {finding.decidedBy ? ` by ${finding.decidedBy}` : ''}: {finding.words}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
