async function request(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const api = {
  health: () => request('/health'),
  startCrawl: (body) => request('/crawl', { method: 'POST', body: JSON.stringify(body) }),
  listJobs: () => request('/crawl/jobs').then((data) => data.jobs),
  getJob: (jobId) => request(`/crawl/jobs/${jobId}`).then((data) => data.job),
  getPage: (jobId, pageId) => request(`/crawl/jobs/${jobId}/pages/${pageId}`),
  cancelJob: (jobId) => request(`/crawl/jobs/${jobId}/cancel`, { method: 'POST' }),
  deleteJob: (jobId) => request(`/crawl/jobs/${jobId}`, { method: 'DELETE' }),
  exportUrl: (jobId) => `/api/crawl/jobs/${jobId}/export`,
};
