import { useEffect, useState } from 'react';
import { AlertTriangle, PenLine } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { PageTitle } from '@/components/shell';
import { Skeleton } from '@/components/ui/skeleton';
import { ContentForm } from '@/components/content/ContentForm';
import { ContentOutput } from '@/components/content/ContentOutput';
import { EmptyState } from '@/components/shared';
import { useJobs } from '@/hooks/useJobs';
import { api } from '@/lib/api';

const EMPTY = {
  format: 'blog',
  topic: '',
  keywords: '',
  audience: '',
  tone: 'professional',
  length: 'medium',
  notes: '',
  jobId: '',
  pageId: '',
};

/** Content Studio: pick a format, write a brief, get keyword-checked content back. */
export function ContentStudioPage() {
  const { jobs } = useJobs();
  const [form, setForm] = useState(EMPTY);
  const [pages, setPages] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [ai, setAi] = useState(null);

  useEffect(() => {
    api
      .contentFormats()
      .then((data) => setAi(data.ai))
      .catch(() => setAi({ configured: false }));
  }, []);

  // The page picker only appears for `optimize`, so pages load with the chosen crawl
  useEffect(() => {
    if (!form.jobId) {
      setPages(null);
      return undefined;
    }
    let cancelled = false;
    api
      .getJob(form.jobId)
      .then((job) => !cancelled && setPages((job.pages || []).filter((page) => !page.error)))
      .catch(() => !cancelled && setPages([]));
    return () => {
      cancelled = true;
    };
  }, [form.jobId]);

  const submit = async () => {
    setLoading(true);
    setError(null);
    try {
      const { format, keywords, topic, audience, tone, length, notes, jobId, pageId } = form;
      setResult(await api.generateContent(format, { topic, keywords, audience, tone, length, notes, jobId, pageId }));
      toast.success('Content generated');
    } catch (err) {
      setError(err.message);
      toast.error('Generation failed');
    } finally {
      setLoading(false);
    }
  };

  const analyzedJobs = (jobs || []).filter((job) => job.summary?.pagesCrawled > 0);

  return (
    <>
      <PageTitle
        title="Content Studio"
        description="Generate LinkedIn posts, YouTube scripts and blog articles built to rank and to be quoted by answer engines — or rewrite a page you already crawled."
      />

      {ai && !ai.configured && (
        <Alert variant="destructive" className="mb-4">
          <AlertTriangle />
          <AlertTitle>No AI provider configured</AlertTitle>
          <AlertDescription>
            Content generation needs an API key. Set one for <code>AI_PROVIDER={ai.provider}</code> in{' '}
            <code>server/.env</code>, then restart the server.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-start">
        <ContentForm
          value={form}
          onChange={setForm}
          onSubmit={submit}
          loading={loading}
          jobs={analyzedJobs}
          pages={pages}
          disabled={ai ? !ai.configured : false}
        />

        <div className="space-y-4">
          {error && (
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertTitle>Could not generate</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {loading && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">Writing — a blog article can take up to a minute.</p>
              <Skeleton className="h-48 rounded-xl" />
              <Skeleton className="h-32 rounded-xl" />
            </div>
          )}
          {!loading && result && <ContentOutput result={result} />}
          {!loading && !result && !error && (
            <EmptyState
              icon={PenLine}
              title="Nothing generated yet"
              description="Pick a format, describe the topic and keywords, and the generated content will appear here with a keyword check."
            />
          )}
        </div>
      </div>
    </>
  );
}
