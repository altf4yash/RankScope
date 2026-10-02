async function request(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // A 502/504 with no JSON body is the dev proxy failing to reach the API (down or restarting),
    // not an answer from it — the API's own errors always carry a message
    const unreachable = !data.error && (res.status === 502 || res.status === 504);
    const message = unreachable
      ? 'Could not reach the API server — it may be restarting. Try again in a moment.'
      : data.error || `Request failed (${res.status})`;
    const err = new Error(message);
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
  inspectSite: (domain) => request('/sites/inspect', { method: 'POST', body: JSON.stringify({ domain }) }),
  createSite: (body) => request('/sites', { method: 'POST', body: JSON.stringify(body) }).then((data) => data.site),
  updateSite: (id, body) => request(`/sites/${id}`, { method: 'PATCH', body: JSON.stringify(body) }).then((data) => data.site),
  deleteSite: (id) => request(`/sites/${id}`, { method: 'DELETE' }),
  siteHistory: (id) => request(`/sites/${id}/history`).then((data) => data.history),
  gscStatus: () => request('/gsc/status'),
  searchOverview: (id, days = 28) => request(`/sites/${id}/gsc?days=${days}`),
  syncSearch: (id, { full = false } = {}) =>
    request(`/sites/${id}/gsc/sync`, { method: 'POST', body: JSON.stringify({ full }) }).then((data) => data.state),
  searchQuery: (id, query, days = 90) => request(`/sites/${id}/gsc/query?q=${encodeURIComponent(query)}&days=${days}`),
  visibility: (id) => request(`/sites/${id}/visibility`),
  visibilitySuggestions: (id, from) => request(`/sites/${id}/visibility/suggestions?from=${from}`).then((data) => data.suggestions),
  addVisibilityQuestions: (id, questions) =>
    request(`/sites/${id}/visibility/questions`, { method: 'POST', body: JSON.stringify({ questions }) }),
  removeVisibilityQuestion: (id, questionId) => request(`/sites/${id}/visibility/questions/${questionId}`, { method: 'DELETE' }),
  runVisibilitySweep: (id) => request(`/sites/${id}/visibility/sweep`, { method: 'POST' }).then((data) => data.sweep),
  visibilityCheck: (id, checkId) => request(`/sites/${id}/visibility/checks/${checkId}`).then((data) => data.check),
  automation: (id) => request(`/sites/${id}/automation`),
  updateAutomation: (id, body) => request(`/sites/${id}/automation`, { method: 'PUT', body: JSON.stringify(body) }),
  runAutomation: (id) => request(`/sites/${id}/automation/run`, { method: 'POST' }),
  siteFocus: (id) => request(`/sites/${id}/focus`),
  setSiteFocus: (id, category) =>
    request(`/sites/${id}/focus`, { method: 'PUT', body: JSON.stringify({ category }) }),
  pipeline: (id) => request(`/sites/${id}/pipeline`),
  pipelineFixes: (id) => request(`/sites/${id}/pipeline/fixes`),
  createDraft: (id, body = {}) =>
    request(`/sites/${id}/pipeline/drafts`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.draft),
  getDraft: (id, draftId) => request(`/sites/${id}/pipeline/drafts/${draftId}`).then((data) => data.draft),
  previewPublication: (id, draftId) => request(`/sites/${id}/pipeline/drafts/${draftId}/preview`),
  fillPlaceholders: (id, draftId, fills) =>
    request(`/sites/${id}/pipeline/drafts/${draftId}/placeholders`, { method: 'PATCH', body: JSON.stringify({ fills }) }),
  publishDraft: (id, draftId, body = {}) =>
    request(`/sites/${id}/pipeline/drafts/${draftId}/publish`, { method: 'POST', body: JSON.stringify(body) }),
  publishedList: (id) => request(`/sites/${id}/pipeline/published`),
  withdrawPublication: (id, publicationId) =>
    request(`/sites/${id}/pipeline/published/${publicationId}/withdraw`, { method: 'POST' }),
  reviewDraft: (id, draftId, body) =>
    request(`/sites/${id}/pipeline/drafts/${draftId}`, { method: 'PATCH', body: JSON.stringify(body) }).then((data) => data.draft),
  deleteDraft: (id, draftId) => request(`/sites/${id}/pipeline/drafts/${draftId}`, { method: 'DELETE' }),
  competitors: (id) => request(`/sites/${id}/competitors`),
  getCompetitor: (id, competitorId) => request(`/sites/${id}/competitors/${competitorId}`).then((data) => data.competitor),
  discoverCompetitors: (id) => request(`/sites/${id}/competitors/discover`, { method: 'POST' }),
  addCompetitor: (id, domain) =>
    request(`/sites/${id}/competitors`, { method: 'POST', body: JSON.stringify({ domain }) }).then((data) => data.competitor),
  updateCompetitor: (id, competitorId, body) =>
    request(`/sites/${id}/competitors/${competitorId}`, { method: 'PATCH', body: JSON.stringify(body) }).then((data) => data.competitor),
  removeCompetitor: (id, competitorId) => request(`/sites/${id}/competitors/${competitorId}`, { method: 'DELETE' }),
  crawlCompetitor: (id, competitorId, body = {}) =>
    request(`/sites/${id}/competitors/${competitorId}/crawl`, { method: 'POST', body: JSON.stringify(body) }),
  pageSpeed: (id) => request(`/sites/${id}/pagespeed`),
  runPageSpeed: (id, body = {}) => request(`/sites/${id}/pagespeed`, { method: 'POST', body: JSON.stringify(body) }),
  searchPage: (id, url, days = 90) => request(`/sites/${id}/gsc/page?url=${encodeURIComponent(url)}&days=${days}`),
};
