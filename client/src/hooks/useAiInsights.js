import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

/**
 * Loads the cached AI insights for a crawl, and generates them on demand.
 *
 * A 404 means "not generated yet", which is a normal state rather than an error,
 * so it resolves to `insights: null` and lets the UI offer the generate button.
 */
export function useAiInsights(jobId, { enabled = true } = {}) {
  const [insights, setInsights] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!jobId || !enabled) return undefined;
    let cancelled = false;

    setLoading(true);
    api
      .getAiInsights(jobId)
      .then((data) => !cancelled && setInsights(data))
      .catch((err) => {
        if (cancelled) return;
        setInsights(null);
        if (err.status !== 404) setError(err.message);
      })
      .finally(() => !cancelled && setLoading(false));

    return () => {
      cancelled = true;
    };
  }, [jobId, enabled]);

  const generate = useCallback(
    async ({ refresh = false } = {}) => {
      if (!jobId) return;
      setLoading(true);
      setError(null);
      try {
        setInsights(await api.generateAiInsights(jobId, { refresh }));
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    },
    [jobId],
  );

  return { insights, loading, error, generate };
}
