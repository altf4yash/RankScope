import { useEffect, useRef, useState } from 'react';
import { Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Panel } from '@/components/shell';
import {
  AreaField,
  ChipGroup,
  FormSection,
  SelectField,
  TextField,
  fromCommas,
  fromLines,
  humanize,
  toCommas,
  toLines,
} from './fields';
import { pickChoices, useAssistantFields } from '@/lib/assistant';

/**
 * The brand profile: what the business is, how it sounds, what marketing is for, where it posts and
 * what it must never say. Every marketing agent reads this before it writes anything.
 *
 * A suggestion from "Draft from website" fills only fields that are still empty and marks them, the
 * same rule as site autofill: what someone typed is a decision, and a suggestion must not overwrite it.
 */

/**
 * The words that say which metric an objective is measured by, for when the assistant leaves it out
 * ("Improve rankings for…" is traffic, "Earn AI citations…" is authority). Any business's wording.
 */
const METRIC_WORDS = {
  leads: ['lead', 'enquir', 'inquir', 'quote', 'sign-up', 'signup', 'booking', 'contact', 'demo'],
  conversions: ['conversion', 'purchase', 'sale', 'buy', 'order', 'revenue', 'subscri'],
  traffic: ['traffic', 'click', 'visit', 'ranking', 'rank', 'search', 'organic', 'seo', 'session'],
  awareness: ['awareness', 'reach', 'impression', 'visibility', 'brand', 'follower', 'audience'],
  engagement: ['engag', 'comment', 'share', 'like', 'interact', 'community', 'content', 'publish', 'educat', 'post'],
  retention: ['retention', 'renew', 'repeat', 'churn', 'loyal', 'returning'],
  // Not a bare "link": it would match "LinkedIn"
  authority: ['authority', 'citation', 'cite', 'backlink', 'link building', 'inbound link', 'trust', 'expert', 'mention'],
};

const toForm = (profile) => ({
  summary: profile.summary ?? '',
  positioning: profile.positioning ?? '',
  tone: profile.voice?.tone ?? null,
  emoji: profile.voice?.emoji ?? null,
  traits: toCommas(profile.voice?.traits),
  do: toLines(profile.voice?.do),
  dont: toLines(profile.voice?.dont),
  preferredTerms: toCommas(profile.voice?.preferredTerms),
  bannedTerms: toLines(profile.voice?.bannedTerms),
  languages: toCommas(profile.voice?.languages),
  objectives: (profile.objectives ?? []).map((objective) => ({ ...objective })),
  market: profile.contentPreferences?.market ?? '',
  timezone: profile.contentPreferences?.timezone ?? '',
  platforms: profile.contentPreferences?.platforms ?? [],
  formats: profile.contentPreferences?.formats ?? [],
  postsPerWeek: profile.contentPreferences?.postsPerWeek ?? '',
  // Kept as text while typing; numbers on save
  postsPerPlatform: Object.fromEntries(Object.entries(profile.contentPreferences?.postsPerPlatform ?? {}).map(([platform, count]) => [platform, String(count)])),
  ctas: toLines(profile.contentPreferences?.ctas),
  hashtags: toCommas(profile.contentPreferences?.hashtags),
  topicsToPrioritize: toLines(profile.contentPreferences?.topicsToPrioritize),
  topicsToAvoid: toLines(profile.contentPreferences?.topicsToAvoid),
  referenceCategory: profile.contentPreferences?.referenceCategory ?? '',
  referenceShare: profile.contentPreferences?.referenceShare == null ? '' : String(profile.contentPreferences.referenceShare),
  regulator: profile.compliance?.regulator ?? '',
  disclaimers: toLines(profile.compliance?.disclaimers),
  bannedClaims: toLines(profile.compliance?.bannedClaims),
  reviewNotes: profile.compliance?.reviewNotes ?? '',
  brandTerms: toCommas(profile.brandTerms),
});

/** Posts a week per chosen channel; a channel no longer chosen, or left empty, is dropped. */
const cadenceOfForm = (form) =>
  Object.fromEntries(
    form.platforms
      .map((platform) => [platform, Number(form.postsPerPlatform?.[platform])])
      .filter(([, count]) => Number.isInteger(count) && count > 0),
  );

const cadenceTotal = (form) => {
  const counts = Object.values(cadenceOfForm(form));
  return counts.length ? counts.reduce((sum, count) => sum + count, 0) : null;
};

/** One number box per chosen channel, plus our recommendation in one click. */
function CadenceFields({ form, options, onChange }) {
  const recommended = options.recommendedCadence ?? {};
  const total = cadenceTotal(form);
  const setOne = (platform) => (event) => onChange({ ...form.postsPerPlatform, [platform]: event.target.value.replace(/\D/g, '').slice(0, 2) });
  const useRecommended = () => onChange(Object.fromEntries(form.platforms.map((platform) => [platform, String(recommended[platform] ?? 1)])));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-medium">Posts a week, per platform</div>
          <p className="text-xs text-muted-foreground">
            The plan fills each platform to its own count. Reach on Instagram and Facebook comes from posting most days; one blog article a week is plenty.
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" className="h-8" onClick={useRecommended}>
          Use recommended
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {form.platforms.map((platform) => (
          <label key={platform} className="min-w-0 space-y-1">
            <span className="block truncate text-xs text-muted-foreground">{humanize(platform)}</span>
            <Input
              inputMode="numeric"
              aria-label={`Posts a week on ${humanize(platform)}`}
              value={form.postsPerPlatform?.[platform] ?? ''}
              onChange={setOne(platform)}
              placeholder={recommended[platform] ? `e.g. ${recommended[platform]}` : ''}
              className="h-8 tabular-nums"
            />
          </label>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {total
          ? `${total} posts a week in all. Each one is written for approval (about $0.01 to write), so a person approves ${total} a week.`
          : `Empty: the plan spreads ${form.postsPerWeek || 3} posts a week across these platforms.`}
      </p>
    </div>
  );
}

const toPatch = (form) => ({
  summary: form.summary || null,
  positioning: form.positioning || null,
  voice: {
    tone: form.tone,
    emoji: form.emoji,
    traits: fromCommas(form.traits),
    do: fromLines(form.do),
    dont: fromLines(form.dont),
    preferredTerms: fromCommas(form.preferredTerms),
    bannedTerms: fromLines(form.bannedTerms),
    languages: fromCommas(form.languages),
  },
  objectives: form.objectives.filter((objective) => objective.goal?.trim()),
  contentPreferences: {
    market: form.market.trim() || null,
    timezone: form.timezone.trim() || null,
    platforms: form.platforms,
    formats: form.formats,
    // With a rhythm per channel, the total is their sum (campaigns and the assistant still read the total)
    postsPerWeek: cadenceTotal(form) ?? (form.postsPerWeek === '' ? null : Number(form.postsPerWeek)),
    postsPerPlatform: cadenceOfForm(form),
    ctas: fromLines(form.ctas),
    hashtags: fromCommas(form.hashtags),
    topicsToPrioritize: fromLines(form.topicsToPrioritize),
    topicsToAvoid: fromLines(form.topicsToAvoid),
    referenceCategory: form.referenceCategory.trim() || null,
    referenceShare: form.referenceShare === '' ? null : Number(form.referenceShare),
  },
  compliance: {
    regulator: form.regulator || null,
    disclaimers: fromLines(form.disclaimers),
    bannedClaims: fromLines(form.bannedClaims),
    reviewNotes: form.reviewNotes || null,
  },
  brandTerms: fromCommas(form.brandTerms),
});

/** Suggested values for the profile fields a suggestion can fill. */
const suggestedFields = (suggestion) => ({
  summary: suggestion.summary ?? '',
  positioning: suggestion.positioning ?? '',
  tone: suggestion.voice?.tone ?? null,
  traits: toCommas(suggestion.voice?.traits),
  do: toLines(suggestion.voice?.do),
  dont: toLines(suggestion.voice?.dont),
  brandTerms: toCommas(suggestion.brandTerms),
});

export function ProfileForm({ profile, options, suggestion, onSave }) {
  const [form, setForm] = useState(() => toForm(profile));
  const [suggested, setSuggested] = useState(() => new Set());
  const [saving, setSaving] = useState(false);
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));

  // A new saved version replaces the form (another tab, or the suggestion panel adding to it)
  useEffect(() => {
    setForm(toForm(profile));
    setSuggested(new Set());
  }, [profile]);

  // Worked out against the current form, not inside an updater: counting inside one reports zero
  useEffect(() => {
    if (!suggestion) return;
    const next = { ...form };
    const filled = [];
    for (const [key, value] of Object.entries(suggestedFields(suggestion))) {
      const empty = form[key] == null || String(form[key]).trim() === '';
      if (empty && value) {
        next[key] = value;
        filled.push(key);
      }
    }
    setForm(next);
    setSuggested(new Set(filled));
    if (filled.length) toast.success(`Filled ${filled.length} empty field${filled.length === 1 ? '' : 's'} — review, then save`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestion]);

  const setObjective = (index, key, value) =>
    setForm((current) => ({
      ...current,
      objectives: current.objectives.map((objective, i) => (i === index ? { ...objective, [key]: value } : objective)),
    }));

  // Saved from the latest form: the assistant's "Apply & save" saves right after applying
  const formRef = useRef(form);
  formRef.current = form;
  const persist = async () => {
    setSaving(true);
    try {
      const saved = await onSave(toPatch(formRef.current));
      toast.success(`Brand saved (version ${saved.version})`);
      return true;
    } catch (err) {
      toast.error(err.message);
      return false;
    } finally {
      setSaving(false);
    }
  };
  const submit = (event) => {
    event.preventDefault();
    persist();
  };
  const dirty = JSON.stringify(toPatch(form)) !== JSON.stringify(toPatch(toForm(profile)));

  const s = (key) => suggested.has(key);

  // M11: the assistant can fill these; Apply puts the value in the form and the person still saves
  const text = (key, label, limit = null) => ({ id: `brand.${key}`, label, value: String(form[key] ?? ''), limit, apply: (value) => set(key)(value) });
  // A chip group as a comma list, kept to the choices it offers
  const list = (key, label, choices) => ({
    id: `brand.${key}`,
    label: `${label} (comma separated, from: ${choices.join(', ')})`,
    value: form[key].join(', '),
    apply: (value) => set(key)(pickChoices(value, choices)),
  });
  useAssistantFields([
    text('summary', 'What the business does', 4000),
    text('positioning', 'Why customers choose it', 1000),
    text('brandTerms', 'Other names people use (comma separated)', 300),
    { ...text('tone', 'Tone'), options: options.tones },
    { ...text('emoji', 'Emoji'), options: options.emoji },
    text('languages', 'Languages (comma separated)', 200),
    text('traits', 'Personality (comma separated)', 300),
    text('do', 'Always (one rule per line)', 2000),
    text('dont', 'Never (one rule per line)', 2000),
    text('preferredTerms', 'Preferred terms (comma separated)', 500),
    text('bannedTerms', 'Banned words and phrases (one per line)', 2000),
    text('hashtags', 'Brand hashtags', 500),
    text('ctas', 'Calls to action (one per line)', 1000),
    text('topicsToPrioritize', 'Topics to prioritise (one per line)', 2000),
    text('topicsToAvoid', 'Topics to avoid (one per line)', 2000),
    text('referenceCategory', 'Reference category (carried in posts about other categories)', 60),
    text('referenceShare', 'Share of those posts that carry it (a whole number of percent, 0 to 100)', 3),
    text('regulator', 'Regulator', 120),
    text('disclaimers', 'Disclaimers (one per line)', 2000),
    text('bannedClaims', 'Banned claims (one per line)', 2000),
    text('reviewNotes', 'Notes for reviewers', 1000),
    text('market', 'Market (country or region the brand sells in)', 120),
    {
      ...text('timezone', 'Timezone (IANA name, e.g. Europe/London)', 60),
      // Only a timezone the browser knows: a typo would schedule every post at the wrong hour
      apply: (value) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: String(value).trim() });
          set('timezone')(String(value).trim());
        } catch {
          /* not a timezone: left as it was */
        }
      },
    },
    list('platforms', 'Platforms to post on', options.platforms),
    list('formats', 'Content formats', options.formats),
    { ...text('postsPerWeek', 'Posts per week (a number)', 3), apply: (value) => /^\d{1,2}$/.test(String(value).trim()) && set('postsPerWeek')(String(value).trim()) },
    // The objectives are rows; the assistant sees and fills them as one line each
    {
      id: 'brand.objectives',
      label: 'Objectives (one per line: goal | metric | target | priority)',
      value: form.objectives.map((objective) => [objective.goal, objective.metric ?? '', objective.target ?? '', objective.priority ?? 'medium'].join(' | ')).join('\n'),
      limit: 2000,
      // The server shapes every line to these columns, whatever layout the model used: a metric and a
      // priority from the choices (a missing metric from the goal's own words), and no target nobody gave
      columns: [
        { name: 'goal' },
        { name: 'metric', options: options.metrics, match: Object.fromEntries(Object.entries(METRIC_WORDS).filter(([metric]) => options.metrics.includes(metric))) },
        { name: 'target', fact: true },
        { name: 'priority', options: options.priorities, fallback: 'medium' },
      ],
      apply: (value) =>
        set('objectives')(
          String(value)
            .split('\n')
            .map((line) => line.replace(/^[^\S\n]*(?:[-*•]|\d+[.)])[^\S\n]+/, '').split('|').map((part) => part.trim()))
            .filter(([goal]) => goal)
            .slice(0, 10)
            .map(([goal, metric = '', target = '', priority = '']) => ({
              goal,
              // "qualified leads" is the leads metric: the exact choice, else the choice its words name
              metric:
                options.metrics.find((entry) => entry === metric.toLowerCase()) ??
                options.metrics.find((entry) => metric.toLowerCase().split(/\W+/).some((word) => word && (word === entry || `${word}s` === entry || word === `${entry}s`))) ??
                null,
              target,
              priority: options.priorities.find((entry) => entry === priority.toLowerCase()) ?? 'medium',
            })),
        ),
    },
  ], { save: persist, dirty });

  return (
    <Panel>
      <form className="space-y-5 p-4 sm:p-5" onSubmit={submit}>
        <FormSection id="basics" info="Who the business is, in its own words. Every agent (planning, writing, tools) reads this first, and quotes from it." title="The business" description="In the business's own words. Agents quote from this, so keep it factual.">
          <AreaField
            id="summary"
            label="What the business does"
            value={form.summary}
            onChange={set('summary')}
            suggested={s('summary')}
            placeholder="We help pet owners in India compare and buy pet insurance, and we handle the claim with them."
          />
          <div id="brand-section-positioning" className="scroll-mt-24">
          <AreaField
            id="positioning"
            label="Why customers choose it"
            value={form.positioning}
            onChange={set('positioning')}
            suggested={s('positioning')}
            rows={2}
            placeholder="Independent advice across insurers, not a single insurer's call centre."
          />
          </div>
          <TextField
            id="brandTerms"
            label="Other names people use"
            value={form.brandTerms}
            onChange={set('brandTerms')}
            suggested={s('brandTerms')}
            hint="Comma separated, e.g. a short name or an old name."
          />
        </FormSection>

        <FormSection id="voice" info="Tone, personality and the always/never rules. The writer follows them in every post, and the quality check fails copy that uses a banned term." title="Voice" description="How every post, caption and script should sound.">
          <div className="grid gap-4 sm:grid-cols-3">
            <SelectField id="tone" label="Tone" value={form.tone} onChange={set('tone')} options={options.tones} suggested={s('tone')} />
            <SelectField id="emoji" label="Emoji" value={form.emoji} onChange={set('emoji')} options={options.emoji} />
            <TextField id="languages" label="Languages" value={form.languages} onChange={set('languages')} placeholder="English, Hinglish" />
          </div>
          <TextField id="traits" label="Personality" value={form.traits} onChange={set('traits')} suggested={s('traits')} placeholder="warm, plain-spoken, expert" />
          <div className="grid gap-4 sm:grid-cols-2">
            <AreaField id="do" label="Always" value={form.do} onChange={set('do')} suggested={s('do')} hint="One rule per line." rows={4} />
            <AreaField id="dont" label="Never" value={form.dont} onChange={set('dont')} suggested={s('dont')} hint="One rule per line." rows={4} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField id="preferredTerms" label="Preferred terms" value={form.preferredTerms} onChange={set('preferredTerms')} hint="Comma separated." />
            <AreaField
              id="bannedTerms"
              label="Banned words and phrases"
              value={form.bannedTerms}
              onChange={set('bannedTerms')}
              hint="One per line. Content using any of these fails the quality check."
              rows={2}
            />
          </div>
        </FormSection>

        <FormSection id="objectives" info="What marketing should achieve (enquiries, traffic, followers…). The planner ranks topics against these goals." title="Objectives" description="What marketing is for. The planner weighs topics against these.">
          <div className="space-y-2">
            {form.objectives.map((objective, index) => (
              <div key={index} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                <Input
                  aria-label="Goal"
                  value={objective.goal ?? ''}
                  onChange={(event) => setObjective(index, 'goal', event.target.value)}
                  placeholder="More enquiries from the website"
                />
                <select
                  aria-label="Metric"
                  value={objective.metric ?? ''}
                  onChange={(event) => setObjective(index, 'metric', event.target.value || null)}
                  className="h-9 min-w-0 rounded-md border border-input bg-transparent px-2 text-sm"
                >
                  <option value="">Metric</option>
                  {options.metrics.map((metric) => (
                    <option key={metric} value={metric}>
                      {humanize(metric)}
                    </option>
                  ))}
                </select>
                <Input
                  aria-label="Target"
                  value={objective.target ?? ''}
                  onChange={(event) => setObjective(index, 'target', event.target.value)}
                  placeholder="Your target, e.g. 40 a month"
                />
                <select
                  aria-label="Priority"
                  value={objective.priority ?? 'medium'}
                  onChange={(event) => setObjective(index, 'priority', event.target.value)}
                  className="h-9 min-w-0 rounded-md border border-input bg-transparent px-2 text-sm"
                >
                  {options.priorities.map((priority) => (
                    <option key={priority} value={priority}>
                      {humanize(priority)}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-9 text-muted-foreground hover:text-destructive"
                  aria-label="Remove objective"
                  onClick={() => set('objectives')(form.objectives.filter((_entry, i) => i !== index))}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={form.objectives.length >= 10}
              onClick={() => set('objectives')([...form.objectives, { goal: '', metric: null, target: '', priority: 'medium' }])}
            >
              <Plus className="size-3.5" /> Add objective
            </Button>
          </div>
        </FormSection>

        <FormSection id="channels" info="Which platforms and formats the planner schedules, how often, and the hashtags and calls to action the writer uses. The tools fill their platform fields from this too." title="Channels and content" description="Where to post, in what formats, and how often.">
          <ChipGroup label="Platforms" options={options.platforms} value={form.platforms} onChange={set('platforms')} />
          <ChipGroup label="Formats" options={options.formats} value={form.formats} onChange={set('formats')} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="market"
              label="Market"
              value={form.market}
              onChange={set('market')}
              placeholder="IN"
              hint="Two-letter country code. Decides which holidays and trends the research looks at."
            />
            <TextField
              id="timezone"
              label="Time zone"
              value={form.timezone}
              onChange={set('timezone')}
              placeholder="Asia/Kolkata"
              hint="Posting times in the plan are in this zone."
            />
          </div>
          {form.platforms.length > 0 ? (
            <>
              <CadenceFields form={form} options={options} onChange={set('postsPerPlatform')} />
              <TextField id="hashtags" label="Brand hashtags" value={form.hashtags} onChange={set('hashtags')} placeholder="petinsurance, tommyandfurry" />
            </>
          ) : (
            <div className="grid gap-4 sm:grid-cols-3">
              <TextField id="postsPerWeek" label="Posts per week" value={String(form.postsPerWeek ?? '')} onChange={set('postsPerWeek')} placeholder="5" />
              <TextField id="hashtags" label="Brand hashtags" value={form.hashtags} onChange={set('hashtags')} placeholder="petinsurance, tommyandfurry" className="sm:col-span-2" />
            </div>
          )}
          <AreaField id="ctas" label="Calls to action" value={form.ctas} onChange={set('ctas')} hint="One per line." rows={2} />
          <div className="grid gap-4 sm:grid-cols-2">
            <AreaField id="topicsToPrioritize" label="Topics to prioritise" value={form.topicsToPrioritize} onChange={set('topicsToPrioritize')} rows={3} />
            <AreaField id="topicsToAvoid" label="Topics to avoid" value={form.topicsToAvoid} onChange={set('topicsToAvoid')} rows={3} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="referenceCategory"
              label="Reference category"
              value={form.referenceCategory}
              onChange={set('referenceCategory')}
              placeholder="Pet"
              hint="Posts about your other categories also carry this one (e.g. a pet in a motor or health post)."
            />
            <TextField
              id="referenceShare"
              label="Share of those posts (%)"
              value={form.referenceShare}
              onChange={(value) => set('referenceShare')(String(value ?? '').replace(/\D/g, '').slice(0, 3))}
              placeholder="30"
              hint="The planner picks which posts, spread across the plan. Empty or 0 turns it off."
            />
          </div>
        </FormSection>

        <FormSection
          id="compliance"
          info="Disclaimers are added to every piece word for word by code, and banned claims fail the review. Essential for a regulated business."
          title="Compliance"
          description="Mandatory rules for every piece of content. Essential for a regulated business; optional otherwise."
        >
          <TextField id="regulator" label="Regulator" value={form.regulator} onChange={set('regulator')} placeholder="e.g. IRDAI, SEBI, RBI" />
          <AreaField
            id="disclaimers"
            label="Required disclaimers"
            value={form.disclaimers}
            onChange={set('disclaimers')}
            hint="One per line, exactly as they must appear."
            rows={2}
          />
          <AreaField
            id="bannedClaims"
            label="Claims never to make"
            value={form.bannedClaims}
            onChange={set('bannedClaims')}
            hint="One per line, e.g. “guaranteed claim approval”."
            rows={3}
          />
          <AreaField id="reviewNotes" label="Notes for reviewers" value={form.reviewNotes} onChange={set('reviewNotes')} rows={2} />
        </FormSection>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" needs="write" disabled={saving}>
            {saving ? <Loader2 className="animate-spin" /> : <Save />}
            Save brand
          </Button>
          {suggested.size > 0 && (
            <span className="text-xs text-muted-foreground">
              {suggested.size} field{suggested.size === 1 ? '' : 's'} filled from the website — nothing is saved until you save.
            </span>
          )}
        </div>
      </form>
    </Panel>
  );
}
