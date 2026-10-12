import { useCallback, useContext, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Circle, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/InfoTip';
import { Panel, PanelHeader, scoreTone } from '@/components/shell';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CopyButton, ToolRunContext } from './ToolkitResults';

/**
 * Social Profile SEO (M10): each profile's live fields beside the suggested ones, scored by code before
 * and after, with the link to its settings. "Check again" reads the profiles back through n8n, so a
 * change a person made shows as done here, not taken on trust.
 */

const same = (a, b) => String(a ?? '').replace(/\s+/g, ' ').trim().toLowerCase() === String(b ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** The latest live profiles by platform: the run's, replaced by a fresher read when there is one. */
function useLiveProfiles(siteId) {
  const [state, setState] = useState({ readAt: null, accounts: [], blocker: null, loaded: false });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!siteId) return;
    api
      .liveProfiles(siteId)
      .then((data) => setState({ ...data, loaded: true }))
      .catch(() => setState((current) => ({ ...current, loaded: true })));
  }, [siteId]);
  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const data = await api.refreshProfiles(siteId);
      setState({ ...data, loaded: true });
      toast.success('Profiles read again from the platforms');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }, [siteId]);
  const byPlatform = Object.fromEntries((state.accounts ?? []).map((account) => [account.platform, account]));
  return { ...state, byPlatform, refresh, busy };
}

const liveField = (account, key) => {
  if (!account) return null;
  if (key === 'bio') return account.bio ?? account.description ?? null;
  return account[key] ?? null;
};

function Score({ before, after }) {
  return (
    <span className="text-xs tabular-nums">
      {before ? <span className={scoreTone(before.score)}>{before.score}</span> : <span className="text-muted-foreground">—</span>}
      <span className="text-muted-foreground"> → </span>
      <span className={cn('font-semibold', scoreTone(after.score))}>{after.score}</span>
    </span>
  );
}

function ProfilePanel({ profile, account }) {
  const done = profile.fields.filter((field) => field.suggested && account && same(liveField(account, field.key), field.suggested)).length;
  const toDo = profile.fields.filter((field) => field.suggested && field.changed).length;
  return (
    <Panel>
      <PanelHeader
        title={profile.label}
        info={profile.readable ? 'Read live through n8n with the sign-in it already holds.' : 'Not read automatically yet: compare the suggestions with your profile by eye.'}
        description={
          profile.readable
            ? account
              ? `${done} of ${toDo || profile.fields.length} suggested change${toDo === 1 ? '' : 's'} live`
              : 'Not read yet'
            : 'Compare by eye: not read automatically'
        }
        actions={
          <>
            <Score before={profile.before} after={profile.after} />
            <Button asChild size="sm" variant="outline" className="h-7">
              <a href={profile.editUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-3.5" /> Open settings
              </a>
            </Button>
          </>
        }
      />
      <div className="divide-y">
        {profile.fields.map((field) => {
          const now = liveField(account, field.key) ?? field.current;
          const isLive = field.suggested && account && same(now, field.suggested);
          return (
            <div key={field.key} className="grid gap-2 px-4 py-3 text-[13px] md:grid-cols-[140px_minmax(0,1fr)_minmax(0,1fr)]">
              <div className="text-xs font-medium text-muted-foreground">
                {field.label}
                {field.limit && <div className={cn('font-normal', field.over ? 'text-red-600 dark:text-red-400' : '')}>{field.suggested ? `${field.length} / ${field.limit}` : `up to ${field.limit}`}</div>}
              </div>
              <div className="min-w-0">
                <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Live now</div>
                <div className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{now || (profile.readable ? '—' : 'not read')}</div>
              </div>
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] uppercase tracking-wide text-muted-foreground">Suggested</span>
                  {isLive ? (
                    <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="size-3.5" /> Live
                    </span>
                  ) : (
                    field.suggested && <CopyButton text={field.suggested} />
                  )}
                </div>
                <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{field.suggested || <span className="text-muted-foreground">Keep as it is</span>}</div>
                {field.trimmed && <div className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">Shortened to fit the {field.limit}-character limit.</div>}
                {field.note && <div className="mt-0.5 text-xs text-muted-foreground">{field.note}</div>}
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t px-4 py-2.5 text-xs">
        {profile.after.checks.map((check) => (
          <span key={check.id} className={cn('inline-flex items-center gap-1', check.pass ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground')}>
            {check.pass ? <CheckCircle2 className="size-3.5" /> : <Circle className="size-3.5" />} {check.label}
          </span>
        ))}
      </div>
      {profile.why && <p className="border-t px-4 py-2 text-xs text-muted-foreground">{profile.why}</p>}
    </Panel>
  );
}

export function SocialProfilesResult({ output }) {
  const { siteId } = useContext(ToolRunContext) ?? {};
  const live = useLiveProfiles(siteId);
  const readAt = live.readAt ?? output.readAt;
  const blocker = live.loaded ? live.blocker : output.blocker;
  return (
    <div className="space-y-4">
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[13px] font-semibold">
              {output.profiles.length} profiles for “{output.keyword}”
              <InfoTip text="Scores are worked out by the app (brand in the name, the keyword, a link to your site, the room used, one call to action, a contact), never by the AI. The first number is the profile as it is live, the second with the suggestions." />
            </div>
            <div className="text-xs text-muted-foreground">{readAt ? `Profiles read ${timeAgo(readAt)}` : 'No live profile read yet'}</div>
          </div>
          <Button size="sm" variant="outline" className="h-8" needs="write" disabled={live.busy || Boolean(blocker)} onClick={live.refresh} title={blocker ?? 'Read the profiles again from the platforms, to confirm your changes'}>
            {live.busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} Check again
          </Button>
        </div>
        {blocker && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t bg-amber-500/5 px-4 py-2.5 text-xs">
            <AlertTriangle className="size-3.5 text-amber-600" />
            <span className="min-w-0 flex-1">Live profiles can’t be read: {blocker}.</span>
            <Button asChild size="sm" variant="outline" className="h-7">
              <Link to={`/marketing/${siteId}/publishing`}>Open Publishing</Link>
            </Button>
          </div>
        )}
      </Panel>

      {output.profiles.map((profile) => (
        <ProfilePanel key={profile.platform} profile={profile} account={live.byPlatform[profile.platform] ?? null} />
      ))}

      {output.jsonLd && (
        <Panel>
          <PanelHeader title="Structured data for your website" info="Organization markup tells Google and AI assistants that these profiles and your website are one business." actions={<CopyButton text={output.jsonLd} />} />
          <p className="px-4 pt-3 text-xs text-muted-foreground">Built by the app from your verified facts and the profile links it read. Add it to the home page.</p>
          <pre className="m-4 mt-2 overflow-x-auto rounded-md bg-muted/50 p-3 text-xs">{output.jsonLd}</pre>
        </Panel>
      )}
    </div>
  );
}
