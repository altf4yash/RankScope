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
    err.code = data.code ?? null;
    // The session ended (or was ended by an admin): the app goes back to its sign-in screen
    // Signed out, or told to choose a new password first: the gate re-reads the state and shows the right screen
    if ((res.status === 401 && data.code === 'auth_required') || data.code === 'password_change_required') window.dispatchEvent(new Event('rankscope:signed-out'));
    throw err;
  }
  return data;
}

/**
 * Sends a file from the person's computer as the request body (streamed, not JSON), reporting progress
 * (0–1) as it goes: a video can take minutes, and fetch cannot tell how far an upload has got.
 */
function uploadFile(path, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api${path}`);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.upload.onprogress = (event) => event.lengthComputable && onProgress?.(event.loaded / event.total);
    xhr.onload = () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText || '{}');
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data);
      if (xhr.status === 401 && data.code === 'auth_required') window.dispatchEvent(new Event('rankscope:signed-out'));
      reject(new Error(data.error || (xhr.status === 413 ? 'The file is too large.' : `Upload failed (${xhr.status})`)));
    };
    xhr.onerror = () => reject(new Error('The upload was interrupted. Check the connection and try again.'));
    xhr.send(file);
  });
}

export const api = {
  health: () => request('/health'),
  authState: () => request('/auth/state'),
  login: (body) => request('/auth/login', { method: 'POST', body: JSON.stringify(body) }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  describeLink: (token) => request(`/auth/link?token=${encodeURIComponent(token)}`),
  useLink: (body) => request('/auth/link', { method: 'POST', body: JSON.stringify(body) }),
  changePassword: (body) => request('/auth/password', { method: 'POST', body: JSON.stringify(body) }),
  users: () => request('/users'),
  inviteUser: (body) => request('/users/invites', { method: 'POST', body: JSON.stringify(body) }),
  revokeInvite: (inviteId) => request(`/users/invites/${inviteId}`, { method: 'DELETE' }),
  updateUser: (userId, body) => request(`/users/${userId}`, { method: 'PATCH', body: JSON.stringify(body) }).then((data) => data.user),
  resetUser: (userId) => request(`/users/${userId}/reset`, { method: 'POST' }),
  signOutUser: (userId) => request(`/users/${userId}/sessions`, { method: 'DELETE' }),
  addUser: (body) => request('/users', { method: 'POST', body: JSON.stringify(body) }).then((data) => data.user),
  setUserPassword: (userId, body) => request(`/users/${userId}/password`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.user),
  appSettings: () => request('/admin/settings'),
  revealAppSetting: (key) => request(`/admin/settings/${encodeURIComponent(key)}/value`),
  saveAppSettings: (changes) => request('/admin/settings', { method: 'PUT', body: JSON.stringify({ changes }) }),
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
  // Rewrite one crawled page from its own SEO/AEO/GEO findings (what remains of Content Studio)
  optimizePage: (body) => request('/content/optimize', { method: 'POST', body: JSON.stringify(body) }),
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
  // Phase 11b: how a site receives what it publishes, alerts, and the agent report
  publishSettings: (id) => request(`/sites/${id}/publishing`),
  savePublishSettings: (id, body) => request(`/sites/${id}/publishing`, { method: 'PUT', body: JSON.stringify(body) }),
  testPublishSettings: (id) => request(`/sites/${id}/publishing/test`, { method: 'POST' }),
  publicationDownloadUrl: (id, publicationId, format = 'json') => `/api/sites/${id}/pipeline/published/${publicationId}/download?format=${format}`,
  siteAlerts: (id, status = 'open') => request(`/sites/${id}/alerts?status=${status}`).then((data) => data.alerts),
  runAlerts: (id) => request(`/sites/${id}/alerts/run`, { method: 'POST' }),
  dismissAlert: (id, alertId) => request(`/sites/${id}/alerts/${alertId}/dismiss`, { method: 'POST' }).then((data) => data.alert),
  agentReport: (id, days = 7) => request(`/sites/${id}/report?days=${days}`),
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
  checkPublications: (id) => request(`/sites/${id}/pipeline/published/check`, { method: 'POST' }).then((data) => data.checks),
  checkPublication: (id, publicationId) =>
    request(`/sites/${id}/pipeline/published/${publicationId}/check`, { method: 'POST' }).then((data) => data.check),
  reviewDraft: (id, draftId, body) =>
    request(`/sites/${id}/pipeline/drafts/${draftId}`, { method: 'PATCH', body: JSON.stringify(body) }).then((data) => data.draft),
  deleteDraft: (id, draftId) => request(`/sites/${id}/pipeline/drafts/${draftId}`, { method: 'DELETE' }),
  // M9 Off-page SEO
  offpage: (id) => request(`/sites/${id}/offpage`),
  offpageSummary: (id) => request(`/sites/${id}/offpage/summary`),
  syncOffpage: (id) => request(`/sites/${id}/offpage/sync`, { method: 'POST' }),
  checkBacklinks: (id, ids = null) => request(`/sites/${id}/offpage/check`, { method: 'POST', body: JSON.stringify(ids ? { ids } : {}) }),
  importLinksExport: (id, csv) => request(`/sites/${id}/offpage/import`, { method: 'POST', body: csv, headers: { 'Content-Type': 'text/csv' } }),
  scanMentions: (id) => request(`/sites/${id}/offpage/mentions`, { method: 'POST' }),
  checkListings: (id) => request(`/sites/${id}/offpage/listings/check`, { method: 'POST' }),
  trackCitedSources: (id, domains) => request(`/sites/${id}/offpage/track`, { method: 'POST', body: JSON.stringify({ domains }) }),
  backlinksCsvUrl: (id) => `/api/sites/${id}/offpage/backlinks.csv`,

  // Messaging: WhatsApp and SMS through MSG91
  messaging: (id) => request(`/sites/${id}/messaging`),
  saveMessaging: (id, body) => request(`/sites/${id}/messaging/settings`, { method: 'PUT', body: JSON.stringify(body) }),
  messagingWebhook: (id) => request(`/sites/${id}/messaging/webhook`),
  messagingTemplates: (id, { refresh = false } = {}) => request(`/sites/${id}/messaging/templates${refresh ? '?refresh=1' : ''}`),
  sendTestMessage: (id, body) => request(`/sites/${id}/messaging/test`, { method: 'POST', body: JSON.stringify(body) }),
  messagingMessages: (id, { channel = '', direction = '', status = '', number = '', limit = 50, offset = 0 } = {}) =>
    request(`/sites/${id}/messaging/messages?${new URLSearchParams({ ...(channel ? { channel } : {}), ...(direction ? { direction } : {}), ...(status ? { status } : {}), ...(number ? { number } : {}), limit: String(limit), offset: String(offset) })}`),
  messagingConversations: (id, { status = 'open', q = '', page = 1 } = {}) =>
    request(`/sites/${id}/messaging/conversations?${new URLSearchParams({ status, page: String(page), ...(q ? { q } : {}) })}`),
  messagingConversation: (id, number) => request(`/sites/${id}/messaging/conversations/${encodeURIComponent(number)}`),
  updateMessagingConversation: (id, number, body) => request(`/sites/${id}/messaging/conversations/${encodeURIComponent(number)}`, { method: 'PUT', body: JSON.stringify(body) }),
  draftMessagingReply: (id, number) => request(`/sites/${id}/messaging/conversations/${encodeURIComponent(number)}/draft`, { method: 'POST' }),
  sendMessagingReply: (id, number, body) => request(`/sites/${id}/messaging/conversations/${encodeURIComponent(number)}/reply`, { method: 'POST', body: JSON.stringify(body) }),
  messagingCallback: (id, number) => request(`/sites/${id}/messaging/conversations/${encodeURIComponent(number)}/callback`, { method: 'POST' }),
  discardMessagingReply: (id, replyId) => request(`/sites/${id}/messaging/replies/${encodeURIComponent(replyId)}`, { method: 'DELETE' }),
  messagingStudio: (id) => request(`/sites/${id}/messaging/studio`),
  draftMessagingTemplate: (id, body) => request(`/sites/${id}/messaging/studio/draft`, { method: 'POST', body: JSON.stringify(body) }),
  addMessagingTemplate: (id, body) => request(`/sites/${id}/messaging/studio`, { method: 'POST', body: JSON.stringify(body) }),
  updateMessagingTemplate: (id, templateId, body) => request(`/sites/${id}/messaging/studio/${encodeURIComponent(templateId)}`, { method: 'PUT', body: JSON.stringify(body) }),
  submitMessagingTemplate: (id, templateId) => request(`/sites/${id}/messaging/studio/${encodeURIComponent(templateId)}/submit`, { method: 'POST' }),
  linkMessagingTemplate: (id, templateId) => request(`/sites/${id}/messaging/studio/${encodeURIComponent(templateId)}/msg91`, { method: 'POST' }),
  removeMessagingTemplate: (id, templateId) => request(`/sites/${id}/messaging/studio/${encodeURIComponent(templateId)}`, { method: 'DELETE' }),
  messagingCampaigns: (id) => request(`/sites/${id}/messaging/campaigns`),
  messagingCampaign: (id, campaignId) => request(`/sites/${id}/messaging/campaigns/${encodeURIComponent(campaignId)}`),
  createMessagingCampaign: (id, body) => request(`/sites/${id}/messaging/campaigns`, { method: 'POST', body: JSON.stringify(body) }),
  updateMessagingCampaign: (id, campaignId, body) => request(`/sites/${id}/messaging/campaigns/${encodeURIComponent(campaignId)}`, { method: 'PUT', body: JSON.stringify(body) }),
  previewMessagingCampaign: (id, campaignId) => request(`/sites/${id}/messaging/campaigns/${encodeURIComponent(campaignId)}/preview`, { method: 'POST' }),
  approveMessagingCampaign: (id, campaignId, body) => request(`/sites/${id}/messaging/campaigns/${encodeURIComponent(campaignId)}/approve`, { method: 'POST', body: JSON.stringify(body) }),
  pauseMessagingCampaign: (id, campaignId) => request(`/sites/${id}/messaging/campaigns/${encodeURIComponent(campaignId)}/pause`, { method: 'POST' }),
  resumeMessagingCampaign: (id, campaignId) => request(`/sites/${id}/messaging/campaigns/${encodeURIComponent(campaignId)}/resume`, { method: 'POST' }),
  cancelMessagingCampaign: (id, campaignId) => request(`/sites/${id}/messaging/campaigns/${encodeURIComponent(campaignId)}/cancel`, { method: 'POST' }),
  removeMessagingCampaign: (id, campaignId) => request(`/sites/${id}/messaging/campaigns/${encodeURIComponent(campaignId)}`, { method: 'DELETE' }),
  messagingRecipients: (id, campaignId, { status = '', page = 1 } = {}) =>
    request(`/sites/${id}/messaging/campaigns/${encodeURIComponent(campaignId)}/recipients?${new URLSearchParams({ page: String(page), ...(status ? { status } : {}) })}`),
  messagingJourneys: (id) => request(`/sites/${id}/messaging/journeys`),
  createMessagingJourney: (id, body) => request(`/sites/${id}/messaging/journeys`, { method: 'POST', body: JSON.stringify(body) }),
  updateMessagingJourney: (id, journeyId, body) => request(`/sites/${id}/messaging/journeys/${encodeURIComponent(journeyId)}`, { method: 'PUT', body: JSON.stringify(body) }),
  approveMessagingJourney: (id, journeyId, body) => request(`/sites/${id}/messaging/journeys/${encodeURIComponent(journeyId)}/approve`, { method: 'POST', body: JSON.stringify(body) }),
  pauseMessagingJourney: (id, journeyId) => request(`/sites/${id}/messaging/journeys/${encodeURIComponent(journeyId)}/pause`, { method: 'POST' }),
  resumeMessagingJourney: (id, journeyId) => request(`/sites/${id}/messaging/journeys/${encodeURIComponent(journeyId)}/resume`, { method: 'POST' }),
  removeMessagingJourney: (id, journeyId) => request(`/sites/${id}/messaging/journeys/${encodeURIComponent(journeyId)}`, { method: 'DELETE' }),
  messagingLearning: (id) => request(`/sites/${id}/messaging/learning`),
  acceptMessagingFinding: (id, findingId) => request(`/sites/${id}/messaging/learning/${encodeURIComponent(findingId)}/accept`, { method: 'POST' }),
  dismissMessagingFinding: (id, findingId) => request(`/sites/${id}/messaging/learning/${encodeURIComponent(findingId)}/dismiss`, { method: 'POST' }),
  messagingOptOuts: (id) => request(`/sites/${id}/messaging/opt-outs`),
  setMessagingOptOut: (id, body) => request(`/sites/${id}/messaging/opt-outs`, { method: 'POST', body: JSON.stringify(body) }),

  // The AI calling agent
  calling: (id) => request(`/sites/${id}/calling`),
  callingBackendSettings: (id) => request(`/sites/${id}/calling/backend-settings`),
  saveCallingProfile: (id, body) => request(`/sites/${id}/calling/profile`, { method: 'PUT', body: JSON.stringify(body) }),
  draftCallingPurpose: (id, body) => request(`/sites/${id}/calling/purposes/draft`, { method: 'POST', body: JSON.stringify(body) }),
  suggestPersonaGroups: (id, body) => request(`/sites/${id}/calling/personas/suggest`, { method: 'POST', body: JSON.stringify(body) }),
  // One page of calls: `{ calls, total, page, pageSize, counts }` (counts per status for the same search)
  callingCalls: (id, { status = '', q = '', page = 1, pageSize = 50 } = {}) =>
    request(`/sites/${id}/calling/calls?${new URLSearchParams({ ...(status ? { status } : {}), ...(q ? { q } : {}), page: String(page), pageSize: String(pageSize) })}`),
  callingCall: (id, callId) => request(`/sites/${id}/calling/calls/${callId}`),
  callNow: (id, callId) => request(`/sites/${id}/calling/calls/${callId}/call-now`, { method: 'POST' }),
  cancelCall: (id, callId) => request(`/sites/${id}/calling/calls/${callId}/cancel`, { method: 'POST' }),
  syncCall: (id, callId) => request(`/sites/${id}/calling/calls/${callId}/sync`, { method: 'POST' }),
  syncCalling: (id) => request(`/sites/${id}/calling/sync`, { method: 'POST' }),
  callingCallbacks: (id) => request(`/sites/${id}/calling/callbacks`),
  callbackAction: (id, callbackId, action) => request(`/sites/${id}/calling/callbacks/${callbackId}/${action}`, { method: 'POST' }),
  callingSuggestions: (id) => request(`/sites/${id}/calling/suggestions`),
  reviewCalls: (id) => request(`/sites/${id}/calling/review`, { method: 'POST' }),
  decideCallingSuggestion: (id, suggestionId, action) => request(`/sites/${id}/calling/suggestions/${suggestionId}/${action}`, { method: 'POST' }),
  testCall: (id, body) => request(`/sites/${id}/calling/test`, { method: 'POST', body: JSON.stringify(body) }),
  callingKnowledge: (id) => request(`/sites/${id}/calling/knowledge`),
  buildCallingKnowledge: (id) => request(`/sites/${id}/calling/knowledge/build`, { method: 'POST' }),
  addCallingKnowledge: (id, body) => request(`/sites/${id}/calling/knowledge`, { method: 'POST', body: JSON.stringify(body) }),
  updateCallingKnowledge: (id, passageId, body) => request(`/sites/${id}/calling/knowledge/${passageId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  removeCallingKnowledge: (id, passageId) => request(`/sites/${id}/calling/knowledge/${passageId}`, { method: 'DELETE' }),
  callingLookup: (id, body) => request(`/sites/${id}/calling/knowledge/lookup`, { method: 'POST', body: JSON.stringify(body) }),
  callingKnowledgePage: (id, body) => request(`/sites/${id}/calling/knowledge/page`, { method: 'POST', body: JSON.stringify(body) }),
  exportCallingKnowledge: (id) => request(`/sites/${id}/calling/knowledge/export`),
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

  me: () => request('/me'),

  // Marketing agent: brand intelligence
  marketingBrand: (id) => request(`/sites/${id}/marketing/brand`),
  updateBrandProfile: (id, body) =>
    request(`/sites/${id}/marketing/brand/profile`, { method: 'PATCH', body: JSON.stringify(body) }).then((data) => data.profile),
  suggestBrand: (id) => request(`/sites/${id}/marketing/brand/suggest`, { method: 'POST' }),
  createOffering: (id, body) =>
    request(`/sites/${id}/marketing/brand/offerings`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.offering),
  updateOffering: (id, offeringId, body) =>
    request(`/sites/${id}/marketing/brand/offerings/${offeringId}`, { method: 'PATCH', body: JSON.stringify(body) }).then(
      (data) => data.offering,
    ),
  removeOffering: (id, offeringId) => request(`/sites/${id}/marketing/brand/offerings/${offeringId}`, { method: 'DELETE' }),
  createPersona: (id, body) =>
    request(`/sites/${id}/marketing/brand/personas`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.persona),
  updatePersona: (id, personaId, body) =>
    request(`/sites/${id}/marketing/brand/personas/${personaId}`, { method: 'PATCH', body: JSON.stringify(body) }).then(
      (data) => data.persona,
    ),
  removePersona: (id, personaId) => request(`/sites/${id}/marketing/brand/personas/${personaId}`, { method: 'DELETE' }),
  saveFact: (id, key, body) =>
    request(`/sites/${id}/marketing/brand/facts/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify(body) }).then(
      (data) => data.fact,
    ),
  removeFact: (id, key) => request(`/sites/${id}/marketing/brand/facts/${encodeURIComponent(key)}`, { method: 'DELETE' }),
  brandContext: (id) => request(`/sites/${id}/marketing/context`),
  marketingAudit: (id, limit = 100) => request(`/sites/${id}/marketing/audit?limit=${limit}`).then((data) => data.events),

  // Marketing agent: research and planning
  researchRuns: (id) => request(`/sites/${id}/marketing/research`),
  runResearch: (id, body = {}) =>
    request(`/sites/${id}/marketing/research`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.run),
  researchRun: (id, runId) => request(`/sites/${id}/marketing/research/${runId}`).then((data) => data.run),
  plans: (id) => request(`/sites/${id}/marketing/plans`),
  generatePlan: (id, body = {}) => request(`/sites/${id}/marketing/plans`, { method: 'POST', body: JSON.stringify(body) }),
  plan: (id, planId) => request(`/sites/${id}/marketing/plans/${planId}`),
  updatePlan: (id, planId, body) =>
    request(`/sites/${id}/marketing/plans/${planId}`, { method: 'PATCH', body: JSON.stringify(body) }).then((data) => data.plan),
  deletePlan: (id, planId) => request(`/sites/${id}/marketing/plans/${planId}`, { method: 'DELETE' }),
  addPlanItem: (id, planId, body) =>
    request(`/sites/${id}/marketing/plans/${planId}/items`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.item),
  updatePlanItem: (id, planId, itemId, body) =>
    request(`/sites/${id}/marketing/plans/${planId}/items/${itemId}`, { method: 'PATCH', body: JSON.stringify(body) }).then(
      (data) => data.item,
    ),
  removePlanItem: (id, planId, itemId) => request(`/sites/${id}/marketing/plans/${planId}/items/${itemId}`, { method: 'DELETE' }),
  marketingIdeas: (id, status) => request(`/sites/${id}/marketing/ideas${status ? `?status=${status}` : ''}`).then((data) => data.ideas),
  createMarketingIdea: (id, body) =>
    request(`/sites/${id}/marketing/ideas`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.idea),
  updateMarketingIdea: (id, ideaId, body) =>
    request(`/sites/${id}/marketing/ideas/${ideaId}`, { method: 'PATCH', body: JSON.stringify(body) }).then((data) => data.idea),
  removeMarketingIdea: (id, ideaId) => request(`/sites/${id}/marketing/ideas/${ideaId}`, { method: 'DELETE' }),
  campaigns: (id) => request(`/sites/${id}/marketing/campaigns`).then((data) => data.campaigns),
  createCampaign: (id, body) =>
    request(`/sites/${id}/marketing/campaigns`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.campaign),
  updateCampaign: (id, campaignId, body) =>
    request(`/sites/${id}/marketing/campaigns/${campaignId}`, { method: 'PATCH', body: JSON.stringify(body) }).then((data) => data.campaign),
  removeCampaign: (id, campaignId) => request(`/sites/${id}/marketing/campaigns/${campaignId}`, { method: 'DELETE' }),

  // Marketing agent: campaigns and the content engine
  buildCampaign: (id, body) => request(`/sites/${id}/marketing/campaigns/build`, { method: 'POST', body: JSON.stringify(body) }),
  writeCampaignContent: (id, campaignId) => request(`/sites/${id}/marketing/campaigns/${campaignId}/write`, { method: 'POST' }),
  writePlanContent: (id, planId, itemId = null) =>
    request(`/sites/${id}/marketing/plans/${planId}/write`, { method: 'POST', body: JSON.stringify(itemId ? { itemId } : {}) }),
  marketingFormats: (id) => request(`/sites/${id}/marketing/content/formats`).then((data) => data.formats),
  marketingContent: (id, filters = {}) => {
    const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();
    return request(`/sites/${id}/marketing/content${query ? `?${query}` : ''}`).then((data) => data.content);
  },
  /** The list plus what writing has cost (`spent: { totalUsd, monthUsd }`, deleted pieces included). */
  marketingContentList: (id, filters = {}) => {
    const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();
    return request(`/sites/${id}/marketing/content${query ? `?${query}` : ''}`);
  },
  writeContentPiece: (id, body) => request(`/sites/${id}/marketing/content`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.content),
  repurposeContent: (id, body) => request(`/sites/${id}/marketing/content/repurpose`, { method: 'POST', body: JSON.stringify(body) }),
  contentPiece: (id, contentId) => request(`/sites/${id}/marketing/content/${contentId}`),
  editContentPiece: (id, contentId, body) =>
    request(`/sites/${id}/marketing/content/${contentId}`, { method: 'PATCH', body: JSON.stringify(body) }).then((data) => data.content),
  regenerateContentPiece: (id, contentId, body = {}) =>
    request(`/sites/${id}/marketing/content/${contentId}/regenerate`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.content),
  removeContentPiece: (id, contentId) => request(`/sites/${id}/marketing/content/${contentId}`, { method: 'DELETE' }),
  contentVersion: (id, contentId, versionId) =>
    request(`/sites/${id}/marketing/content/${contentId}/versions/${versionId}`).then((data) => data.version),

  // Marketing agent M4: approval and publishing
  approveContent: (id, contentId, body) => contentAction(id, contentId, 'approve', body),
  rejectContent: (id, contentId, body) => contentAction(id, contentId, 'reject', body),
  withdrawApproval: (id, contentId, body = {}) => contentAction(id, contentId, 'withdraw', body),
  optimizeContent: (id, contentId) => request(`/sites/${id}/marketing/content/${contentId}/optimize`, { method: 'POST' }),
  attachContentImage: (id, contentId, index, url) =>
    request(`/sites/${id}/marketing/content/${contentId}/media/${index}`, { method: 'PUT', body: JSON.stringify({ url }) }).then((data) => data.content),
  // M8 media studio
  brandKit: (id) => request(`/sites/${id}/marketing/brand-kit`),
  saveBrandKit: (id, kit) => request(`/sites/${id}/marketing/brand-kit`, { method: 'PUT', body: JSON.stringify(kit) }),
  uploadBrandMusic: (id, file, { mood = 'warm', source = '', licence = '' } = {}, onProgress) =>
    uploadFile(`/sites/${id}/marketing/brand-kit/music?${new URLSearchParams({ mood, source, licence })}`, file, onProgress),
  uploadBrandLogo: (id, file, onProgress) => uploadFile(`/sites/${id}/marketing/brand-kit/logo`, file, onProgress),
  /** Reference designs: agency posts the brand chose, each read once into its design recipe (~2¢ each) */
  designReferences: (id) => request(`/sites/${id}/marketing/brand-kit/references`).then((data) => data.references),
  addDesignReference: (id, file, onProgress) => uploadFile(`/sites/${id}/marketing/brand-kit/references`, file, onProgress).then((data) => data.reference),
  addDesignReferenceLink: (id, url) => request(`/sites/${id}/marketing/brand-kit/references/link`, { method: 'POST', body: JSON.stringify({ url }) }).then((data) => data.reference),
  removeDesignReference: (id, refId) => request(`/sites/${id}/marketing/brand-kit/references/${refId}`, { method: 'DELETE' }).then((data) => data.references),
  /** A sample card in the (unsaved) kit, as an object URL to show in an <img>; revoke it when done. */
  previewBrandKit: async (id, body) => {
    const res = await fetch(`/api/sites/${id}/marketing/brand-kit/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Preview failed (${res.status})`);
    return URL.createObjectURL(await res.blob());
  },
  /** Stock photos suggested for a piece's picture: `{ query, orientation, photos }` */
  suggestPhotos: (id, contentId, index) => request(`/sites/${id}/marketing/content/${contentId}/photos${index === undefined || index === '' ? '' : `?index=${index}`}`),
  searchPhotos: (id, q, orientation = 'all') => request(`/sites/${id}/marketing/media/photos?${new URLSearchParams({ q, orientation })}`),
  premium: (id) => request(`/sites/${id}/marketing/premium`),
  premiumVoices: (id) => request(`/sites/${id}/marketing/premium/voices`),
  // The media agent again, now, for a piece it could not finish: { mediaAgent, media }
  retryAutoMedia: (id, contentId) => request(`/sites/${id}/marketing/content/${contentId}/auto-media`, { method: 'POST', body: '{}' }),
  /** The Manual tab: polished prompts for making the piece's pictures and video by hand (one AI call) */
  writeManualPrompts: (id, contentId) => request(`/sites/${id}/marketing/content/${contentId}/manual-prompts`, { method: 'POST', body: '{}' }).then((data) => data.content),
  /** A hand-made picture or video for one slot; `brand` adds the logo and contact strip (and a slide's text) */
  uploadManualMedia: (id, contentId, index, file, { brand = false } = {}, onProgress) =>
    uploadFile(`/sites/${id}/marketing/content/${contentId}/manual/${index}/upload${brand ? '?brand=1' : ''}`, file, onProgress).then((data) => data.content),
  /** The Manual tab's video: a person's own clip for one scene, taking it off, and joining them into the video */
  uploadSceneClip: (id, contentId, number, file, onProgress) => uploadFile(`/sites/${id}/marketing/content/${contentId}/manual/scene/${number}/upload`, file, onProgress).then((data) => data.content),
  removeSceneClip: (id, contentId, number) => request(`/sites/${id}/marketing/content/${contentId}/manual/scene/${number}`, { method: 'DELETE' }).then((data) => data.content),
  makeManualVideo: (id, contentId) => request(`/sites/${id}/marketing/content/${contentId}/manual/video`, { method: 'POST', body: '{}' }).then((data) => data.job),
  /** A picture dragged in from another tab, fetched by its link */
  manualFromLink: (id, contentId, index, url, { brand = false } = {}) =>
    request(`/sites/${id}/marketing/content/${contentId}/manual/${index}/link`, { method: 'POST', body: JSON.stringify({ url, brand }) }).then((data) => data.content),
  /** A kept AI design (paid for, passed or refused by the check) goes on the piece */
  useDesignOption: (id, contentId, optionId) => request(`/sites/${id}/marketing/content/${contentId}/design-options/${optionId}/use`, { method: 'POST', body: '{}' }),
  startVideo: (id, contentId, body = {}) => request(`/sites/${id}/marketing/content/${contentId}/video`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.job),
  /** `{ job, defaults: { voice } }` */
  videoJob: (id, contentId) => request(`/sites/${id}/marketing/content/${contentId}/video`),
  /** Makes a kept earlier video (`{ optionId }`) or one of the piece's extra videos (`{ mediaIndex }`) the piece's video */
  useVideo: (id, contentId, choice) => request(`/sites/${id}/marketing/content/${contentId}/video/use`, { method: 'POST', body: JSON.stringify(choice) }).then((data) => data.content),
  /** Stops the video being made for a piece (the Stop button); answers the job */
  stopVideo: (id, contentId) => request(`/sites/${id}/marketing/content/${contentId}/video`, { method: 'DELETE' }).then((data) => data.job),
  aiPhotoOptions: (id, contentId, body) => request(`/sites/${id}/marketing/content/${contentId}/visuals/ai-options`, { method: 'POST', body: JSON.stringify(body) }),
  drawVisuals: (id, contentId, body) => request(`/sites/${id}/marketing/content/${contentId}/visuals`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.content),
  uploadContentMedia: (id, contentId, index, file, onProgress) =>
    uploadFile(`/sites/${id}/marketing/content/${contentId}/media/${index}/upload`, file, onProgress).then((data) => data.content),
  importContent: (id, body) => request(`/sites/${id}/marketing/content/import`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.content),
  contentDestinations: (id, contentId) => request(`/sites/${id}/marketing/content/${contentId}/destinations`),
  scheduleContent: (id, contentId, body) => contentAction(id, contentId, 'schedule', body),
  publishContentNow: (id, contentId, body) => contentAction(id, contentId, 'publish', body),
  // `deliveryId` acts on one destination; without it, on every one that has not gone out
  unscheduleContent: (id, contentId, deliveryId = null) => contentAction(id, contentId, 'unschedule', deliveryId ? { deliveryId } : {}),
  retryContent: (id, contentId, deliveryId = null) => contentAction(id, contentId, 'retry', deliveryId ? { deliveryId } : {}),
  markContentPosted: (id, contentId, body) => contentAction(id, contentId, 'posted', body),
  markContentRemoved: (id, contentId, deliveryId = null) => contentAction(id, contentId, 'removed', deliveryId ? { deliveryId } : {}),
  restoreContent: (id, contentId, deliveryId = null) => contentAction(id, contentId, 'restore', deliveryId ? { deliveryId } : {}),
  republishContent: (id, contentId, deliveryId = null) => contentAction(id, contentId, 'republish', deliveryId ? { deliveryId } : {}),
  // `{ tools, personas }`: the personas fill every "Audience" field
  marketingTools: (id) => request(`/sites/${id}/marketing/tools`),
  runTool: (id, toolId, body) => request(`/sites/${id}/marketing/tools/${toolId}/run`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.run),
  toolRuns: (id, toolId) => request(`/sites/${id}/marketing/tools/runs${toolId ? `?toolId=${toolId}` : ''}`).then((data) => data.runs),
  toolRun: (id, runId) => request(`/sites/${id}/marketing/tools/runs/${runId}`).then((data) => data.run),
  deleteToolRun: (id, runId) => request(`/sites/${id}/marketing/tools/runs/${runId}`, { method: 'DELETE' }),
  toolAction: (id, runId, actionId, body = {}) => request(`/sites/${id}/marketing/tools/runs/${runId}/actions/${actionId}`, { method: 'POST', body: JSON.stringify(body) }),
  leads: (id, stage = null) => request(`/sites/${id}/marketing/leads${stage ? `?stage=${stage}` : ''}`),
  createLead: (id, body) => request(`/sites/${id}/marketing/leads`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.lead),
  updateLead: (id, leadId, body) => request(`/sites/${id}/marketing/leads/${leadId}`, { method: 'PATCH', body: JSON.stringify(body) }).then((data) => data.lead),
  deleteLead: (id, leadId) => request(`/sites/${id}/marketing/leads/${leadId}`, { method: 'DELETE' }),
  logLeadActivity: (id, leadId, body) => request(`/sites/${id}/marketing/leads/${leadId}/activity`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.lead),
  planLead: (id, leadId) => request(`/sites/${id}/marketing/leads/${leadId}/plan`, { method: 'POST' }).then((data) => data.lead),
  addLeadFollowup: (id, leadId, body) => request(`/sites/${id}/marketing/leads/${leadId}/followups`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.lead),
  setLeadFollowup: (id, leadId, followupId, change) =>
    request(`/sites/${id}/marketing/leads/${leadId}/followups/${followupId}`, { method: 'POST', body: JSON.stringify({ change }) }).then((data) => data.lead),
  links: (id, status = null) => request(`/sites/${id}/marketing/links${status ? `?status=${status}` : ''}`),
  linksCsvUrl: (id) => `/api/sites/${id}/marketing/links.csv`,
  createLink: (id, body) => request(`/sites/${id}/marketing/links`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.link),
  updateLink: (id, linkId, body) => request(`/sites/${id}/marketing/links/${linkId}`, { method: 'PATCH', body: JSON.stringify(body) }).then((data) => data.link),
  deleteLink: (id, linkId) => request(`/sites/${id}/marketing/links/${linkId}`, { method: 'DELETE' }),
  checkLink: (id, linkId) => request(`/sites/${id}/marketing/links/${linkId}/check`, { method: 'POST' }).then((data) => data.link),
  marketingDashboard: (id) => request(`/sites/${id}/marketing/dashboard`),
  /** Paid ads: `{ tools, suggestions, measured }`, decided by code from the site's own numbers */
  paidAds: (id) => request(`/sites/${id}/marketing/dashboard/ads`),
  saveMarketingTargets: (id, body) => request(`/sites/${id}/marketing/dashboard/targets`, { method: 'PUT', body: JSON.stringify(body) }).then((data) => data.targets),
  collectMarketingResults: (id) => request(`/sites/${id}/marketing/dashboard/collect`, { method: 'POST' }),
  marketingLearning: (id) => request(`/sites/${id}/marketing/learning`),
  runMarketingLearning: (id) => request(`/sites/${id}/marketing/learning/run`, { method: 'POST' }),
  inbox: (id, status = null) => request(`/sites/${id}/marketing/inbox${status ? `?status=${status}` : ''}`),
  draftInbox: (id, ids = null) => request(`/sites/${id}/marketing/inbox/draft`, { method: 'POST', body: JSON.stringify(ids ? { ids } : {}) }),
  updateInboxItem: (id, itemId, body) => request(`/sites/${id}/marketing/inbox/${itemId}`, { method: 'PATCH', body: JSON.stringify(body) }).then((data) => data.item),
  sendInboxReply: (id, itemId, text) => request(`/sites/${id}/marketing/inbox/${itemId}/send`, { method: 'POST', body: JSON.stringify({ text }) }).then((data) => data.item),
  markInboxReplied: (id, itemId) => request(`/sites/${id}/marketing/inbox/${itemId}/replied`, { method: 'POST' }).then((data) => data.item),
  dismissInboxItem: (id, itemId) => request(`/sites/${id}/marketing/inbox/${itemId}/dismiss`, { method: 'POST' }).then((data) => data.item),
  leadsToQualify: (id) => request(`/sites/${id}/marketing/leads-to-qualify`),
  qualifyLeads: (id) => request(`/sites/${id}/marketing/leads-to-qualify`, { method: 'POST', body: '{}' }),
  growthProgress: (id, runId) => request(`/sites/${id}/marketing/tools/runs/${runId}/progress`),
  assistant: (id) => request(`/sites/${id}/assistant`),
  askAssistant: (id, body) => request(`/sites/${id}/assistant/ask`, { method: 'POST', body: JSON.stringify(body) }),
  // `messageId` + `ref` ("question:0", "action:1") record on the answer that its card was done
  assistantAct: (id, type, params, { messageId = null, ref = null } = {}) => request(`/sites/${id}/assistant/act`, { method: 'POST', body: JSON.stringify({ type, params, messageId, ref }) }),
  clearAssistant: (id) => request(`/sites/${id}/assistant`, { method: 'DELETE' }),
  liveProfiles: (id) => request(`/sites/${id}/marketing/profiles`),
  refreshProfiles: (id) => request(`/sites/${id}/marketing/profiles/refresh`, { method: 'POST' }),
  saveMarketingNumbers: (id, body) => request(`/sites/${id}/marketing/dashboard/numbers`, { method: 'POST', body: JSON.stringify(body) }),
  publishingQueue: (id) => request(`/sites/${id}/marketing/publishing`).then((data) => data.items),
  connections: (id) => request(`/sites/${id}/marketing/connections`),
  connectService: (id, connector, body) =>
    request(`/sites/${id}/marketing/connections/${connector}/token`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.connection),
  n8nWorkflowUrl: (id, { path, platforms } = {}) =>
    `/api/sites/${id}/marketing/connections/n8n/workflow?${new URLSearchParams({ ...(path ? { path } : {}), ...(platforms?.length ? { platforms: platforms.join(',') } : {}) })}`,
  setupN8n: (id, body) => request(`/sites/${id}/marketing/connections/n8n/setup`, { method: 'POST', body: JSON.stringify(body) }),
  inboundCalls: (id) => request(`/sites/${id}/marketing/connections/inbound`).then((data) => data.inbound),
  updateConnectionAccounts: (id, connectionId, accounts) =>
    request(`/sites/${id}/marketing/connections/${connectionId}/accounts`, { method: 'PUT', body: JSON.stringify({ accounts }) }).then((data) => data.connection),
  syncConnection: (id, connectionId) => request(`/sites/${id}/marketing/connections/${connectionId}/sync`, { method: 'POST' }),
  disconnectConnection: (id, connectionId) => request(`/sites/${id}/marketing/connections/${connectionId}`, { method: 'DELETE' }),
};

/** One of a content piece's state-changing actions (approve, schedule, …), answering with the piece. */
function contentAction(id, contentId, action, body = {}) {
  return request(`/sites/${id}/marketing/content/${contentId}/${action}`, { method: 'POST', body: JSON.stringify(body) }).then((data) => data.content);
}
