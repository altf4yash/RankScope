import { useEffect, useState } from 'react';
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

/**
 * The brand profile: what the business is, how it sounds, what marketing is for, where it posts and
 * what it must never say. Every marketing agent reads this before it writes anything.
 *
 * A suggestion from "Draft from website" fills only fields that are still empty and marks them, the
 * same rule as site autofill: what someone typed is a decision, and a suggestion must not overwrite it.
 */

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
  ctas: toLines(profile.contentPreferences?.ctas),
  hashtags: toCommas(profile.contentPreferences?.hashtags),
  topicsToPrioritize: toLines(profile.contentPreferences?.topicsToPrioritize),
  topicsToAvoid: toLines(profile.contentPreferences?.topicsToAvoid),
  regulator: profile.compliance?.regulator ?? '',
  disclaimers: toLines(profile.compliance?.disclaimers),
  bannedClaims: toLines(profile.compliance?.bannedClaims),
  reviewNotes: profile.compliance?.reviewNotes ?? '',
  brandTerms: toCommas(profile.brandTerms),
});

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
    postsPerWeek: form.postsPerWeek === '' ? null : Number(form.postsPerWeek),
    ctas: fromLines(form.ctas),
    hashtags: fromCommas(form.hashtags),
    topicsToPrioritize: fromLines(form.topicsToPrioritize),
    topicsToAvoid: fromLines(form.topicsToAvoid),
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

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const saved = await onSave(toPatch(form));
      toast.success(`Brand saved (version ${saved.version})`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const s = (key) => suggested.has(key);

  return (
    <Panel>
      <form className="space-y-5 p-4 sm:p-5" onSubmit={submit}>
        <FormSection title="The business" description="In the business's own words. Agents quote from this, so keep it factual.">
          <AreaField
            id="summary"
            label="What the business does"
            value={form.summary}
            onChange={set('summary')}
            suggested={s('summary')}
            placeholder="We help pet owners in India compare and buy pet insurance, and we handle the claim with them."
          />
          <AreaField
            id="positioning"
            label="Why customers choose it"
            value={form.positioning}
            onChange={set('positioning')}
            suggested={s('positioning')}
            rows={2}
            placeholder="Independent advice across insurers, not a single insurer's call centre."
          />
          <TextField
            id="brandTerms"
            label="Other names people use"
            value={form.brandTerms}
            onChange={set('brandTerms')}
            suggested={s('brandTerms')}
            hint="Comma separated, e.g. a short name or an old name."
          />
        </FormSection>

        <FormSection title="Voice" description="How every post, caption and script should sound.">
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

        <FormSection title="Objectives" description="What marketing is for. The planner weighs topics against these.">
          <div className="space-y-2">
            {form.objectives.map((objective, index) => (
              <div key={index} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                <Input
                  aria-label="Goal"
                  value={objective.goal ?? ''}
                  onChange={(event) => setObjective(index, 'goal', event.target.value)}
                  placeholder="More pet insurance enquiries"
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
                  placeholder="40 a month"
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

        <FormSection title="Channels and content" description="Where to post, in what formats, and how often.">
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
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField id="postsPerWeek" label="Posts per week" value={String(form.postsPerWeek ?? '')} onChange={set('postsPerWeek')} placeholder="5" />
            <TextField id="hashtags" label="Brand hashtags" value={form.hashtags} onChange={set('hashtags')} placeholder="petinsurance, tommyandfurry" className="sm:col-span-2" />
          </div>
          <AreaField id="ctas" label="Calls to action" value={form.ctas} onChange={set('ctas')} hint="One per line." rows={2} />
          <div className="grid gap-4 sm:grid-cols-2">
            <AreaField id="topicsToPrioritize" label="Topics to prioritise" value={form.topicsToPrioritize} onChange={set('topicsToPrioritize')} rows={3} />
            <AreaField id="topicsToAvoid" label="Topics to avoid" value={form.topicsToAvoid} onChange={set('topicsToAvoid')} rows={3} />
          </div>
        </FormSection>

        <FormSection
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
