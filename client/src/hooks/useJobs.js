import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

/** Crawl job list; polls while any job is still running. */
export function useJobs() {
  const [jobs, setJobs] = useState(null);
  const [error, setError] = useState(null);

  const refresh = useCallback(
    () =>
      api
        .listJobs()
        .then((data) => {
          setJobs(data);
          setError(null);
        })
        .catch((err) => setError(err.message)),
    [],
  );

  useEffect(() => {
    refresh();
  }, [refresh]);

  const hasActive = jobs?.some((job) => ['queued', 'running'].includes(job.status));
  useEffect(() => {
    if (!hasActive) return undefined;
    const timer = setInterval(refresh, 2500);
    return () => clearInterval(timer);
  }, [hasActive, refresh]);

  return { jobs, error, refresh, loading: jobs === null && !error };
}
