import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { getSocket } from '@/lib/socket';

/** Loads a crawl job and keeps it live via Socket.io events while it runs. */
export function useCrawlJob(jobId) {
  const [job, setJob] = useState(null);
  const [error, setError] = useState(null);

  const refresh = useCallback(
    () =>
      api
        .getJob(jobId)
        .then((data) => {
          setJob(data);
          setError(null);
        })
        .catch((err) => {
          // Jobs live in memory on the server, so a restart drops them: stop showing stale data
          if (err.status === 404) setJob(null);
          setError(err.message);
        }),
    [jobId],
  );

  useEffect(() => {
    const socket = getSocket();
    const mine = (payload) => payload.jobId === jobId;
    const patch = (fn) => setJob((current) => (current ? fn(current) : current));

    const onStatus = (p) => mine(p) && patch((j) => ({ ...j, status: p.status }));
    const onSiteChecks = (p) => mine(p) && patch((j) => ({ ...j, siteChecks: p.siteChecks }));
    const onProgress = (p) => mine(p) && patch((j) => ({ ...j, progress: p.progress }));
    const onPage = (p) =>
      mine(p) &&
      patch((j) => (j.pages.some((page) => page.id === p.page.id) ? j : { ...j, pages: [...j.pages, p.page] }));
    // The final snapshot is authoritative (sorted pages, summary), so refetch it
    const onDone = (p) => mine(p) && refresh();

    const subscribe = () => socket.emit('crawl:subscribe', jobId);
    // After a reconnect we may have missed events (or the server restarted), so resync
    const onConnect = () => {
      subscribe();
      refresh();
    };
    subscribe();
    socket.on('connect', onConnect);
    socket.on('crawl:status', onStatus);
    socket.on('crawl:site-checks', onSiteChecks);
    socket.on('crawl:progress', onProgress);
    socket.on('crawl:page', onPage);
    socket.on('crawl:complete', onDone);
    socket.on('crawl:failed', onDone);
    refresh();

    return () => {
      socket.emit('crawl:unsubscribe', jobId);
      socket.off('connect', onConnect);
      socket.off('crawl:status', onStatus);
      socket.off('crawl:site-checks', onSiteChecks);
      socket.off('crawl:progress', onProgress);
      socket.off('crawl:page', onPage);
      socket.off('crawl:complete', onDone);
      socket.off('crawl:failed', onDone);
    };
  }, [jobId, refresh]);

  return { job, error, refresh };
}
