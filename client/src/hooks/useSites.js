import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

/** The site portfolio, with the mutations the Sites screen needs. */
export function useSites() {
  const [sites, setSites] = useState(null);
  const [error, setError] = useState(null);

  const refresh = useCallback(async () => {
    try {
      setSites(await api.listSites());
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const create = useCallback(
    async (body) => {
      const site = await api.createSite(body);
      await refresh();
      return site;
    },
    [refresh],
  );

  const update = useCallback(
    async (id, body) => {
      const site = await api.updateSite(id, body);
      await refresh();
      return site;
    },
    [refresh],
  );

  const remove = useCallback(
    async (id) => {
      await api.deleteSite(id);
      await refresh();
    },
    [refresh],
  );

  return { sites, error, refresh, create, update, remove };
}

/** One site plus its score history. */
export function useSite(siteId) {
  const [site, setSite] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!siteId) return;
    setLoading(true);
    try {
      setSite(await api.getSite(siteId));
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [siteId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { site, error, loading, refresh };
}
