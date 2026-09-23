import { Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { CONTENT_FORMATS, LENGTHS, TONES } from '@/lib/content';
import { hostnameOf } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The Content Studio brief. `optimize` swaps the topic field for a crawl + page picker,
 * because it rewrites a page that was actually crawled rather than writing from a topic.
 */
export function ContentForm({ value, onChange, onSubmit, loading, jobs, pages, disabled }) {
  const set = (key) => (next) => onChange({ ...value, [key]: next });
  const isOptimize = value.format === 'optimize';

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="space-y-2">
        <Label>Format</Label>
        <div className="grid gap-2 sm:grid-cols-2">
          {CONTENT_FORMATS.map(({ key, label, icon: Icon, description }) => (
            <button
              key={key}
              type="button"
              onClick={() => set('format')(key)}
              aria-pressed={value.format === key}
              className={cn(
                'flex items-start gap-3 rounded-xl border p-3 text-left transition-colors hover:bg-muted/40',
                value.format === key && 'border-primary/40 bg-primary/5 hover:bg-primary/5',
              )}
            >
              <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <div className="text-sm font-semibold">{label}</div>
                <p className="text-xs leading-snug text-muted-foreground">{description}</p>
              </div>
            </button>
          ))}
        </div>
      </div>

      <Card>
        <CardContent className="space-y-4 p-4 sm:p-5">
          {isOptimize ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="job">Crawl</Label>
                <Select value={value.jobId ?? ''} onValueChange={set('jobId')}>
                  <SelectTrigger id="job" className="w-full">
                    <SelectValue placeholder={jobs?.length ? 'Choose a crawl' : 'No crawls yet'} />
                  </SelectTrigger>
                  <SelectContent>
                    {(jobs || []).map((job) => (
                      <SelectItem key={job.id} value={job.id}>
                        {hostnameOf(job.url)} · {job.summary?.pagesCrawled ?? 0} pages
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="page">Page</Label>
                <Select value={value.pageId ?? ''} onValueChange={set('pageId')} disabled={!pages?.length}>
                  <SelectTrigger id="page" className="w-full">
                    <SelectValue placeholder={pages?.length ? 'Choose a page' : 'Pick a crawl first'} />
                  </SelectTrigger>
                  <SelectContent>
                    {(pages || []).map((page) => (
                      <SelectItem key={page.id} value={page.id}>
                        {page.title || page.url}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="topic">Topic</Label>
              <Input
                id="topic"
                value={value.topic}
                onChange={(event) => set('topic')(event.target.value)}
                placeholder="How to choose trail running shoes"
                required
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="keywords">Keywords</Label>
            <Input
              id="keywords"
              value={value.keywords}
              onChange={(event) => set('keywords')(event.target.value)}
              placeholder="trail running shoes, lug depth, grip"
            />
            <p className="text-xs text-muted-foreground">Comma separated. The first one is treated as the primary keyword.</p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="audience">Audience</Label>
            <Input
              id="audience"
              value={value.audience}
              onChange={(event) => set('audience')(event.target.value)}
              placeholder="Beginner runners training for a first ultra"
            />
          </div>

          {/* Two columns, not three: this form sits in a narrow column and a 3-up grid truncates the labels */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="tone">Tone</Label>
              <Select value={value.tone} onValueChange={set('tone')}>
                <SelectTrigger id="tone" className="w-full capitalize">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TONES.map((tone) => (
                    <SelectItem key={tone} value={tone} className="capitalize">
                      {tone}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="length">Length</Label>
              <Select value={value.length} onValueChange={set('length')} disabled={isOptimize}>
                <SelectTrigger id="length" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LENGTHS.map(({ key, label }) => (
                    <SelectItem key={key} value={key}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="notes">Extra instructions</Label>
            <Textarea
              id="notes"
              value={value.notes}
              onChange={(event) => set('notes')(event.target.value)}
              placeholder="Mention our 100-day return policy. Avoid comparing competitors by name."
              rows={3}
            />
          </div>
        </CardContent>
      </Card>

      <Button type="submit" disabled={loading || disabled} className="w-full sm:w-auto">
        {loading ? <Loader2 className="animate-spin" /> : <Sparkles />}
        {loading ? 'Generating…' : 'Generate'}
      </Button>
    </form>
  );
}
