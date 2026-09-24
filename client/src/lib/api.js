async function request(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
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
  getAnalysis: (jobId, pillar) => request(`/analysis/${jobId}/${pillar}`),
  getFullAnalysis: (jobId) => request(`/analysis/${jobId}/full`),
  getAiInsights: (jobId) => request(`/ai/insights/${jobId}`).then((data) => data.insights),
  generateAiInsights: (jobId, { refresh = false } = {}) =>
    request(`/ai/insights/${jobId}${refresh ? '?refresh=true' : ''}`, { method: 'POST' }).then((data) => data.insights),
  contentFormats: () => request('/content/formats'),
  generateContent: (format, body) => request(`/content/${format}`, { method: 'POST', body: JSON.stringify(body) }),
  listSites: () => request('/sites').then((data) => data.sites),
  getSite: (id) => request(`/sites/${id}`).then((data) => data.site),
  createSite: (body) => request('/sites', { method: 'POST', body: JSON.stringify(body) }).then((data) => data.site),
  updateSite: (id, body) => request(`/sites/${id}`, { method: 'PATCH', body: JSON.stringify(body) }).then((data) => data.site),
  deleteSite: (id) => request(`/sites/${id}`, { method: 'DELETE' }),
  siteHistory: (id) => request(`/sites/${id}/history`).then((data) => data.history),
};
