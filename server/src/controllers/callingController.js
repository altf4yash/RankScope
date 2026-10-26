import {
  addKnowledge,
  backendSettings,
  buildKnowledge,
  callingStatus,
  callNow,
  cancelCall,
  getCall,
  listCalls,
  listKnowledge,
  lookup,
  receiveEnquiry,
  removeKnowledge,
  saveProfile,
  setPageEnabled,
  exportKnowledge,
  suggestAgentGroups,
  syncCall,
  syncPending,
  updateKnowledge,
} from '../services/calling/index.js';
import { draftPurpose } from '../services/calling/purposeDraft.js';
import { decideSuggestion, listSuggestions, runReview } from '../services/calling/review.js';
import { actOnCallback, listCallbacks } from '../services/calling/advisor.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/** `/api/sites/:id/calling` — the AI calling agent: status, settings, calls and the knowledge base. */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

export const callingController = {
  /** GET — what is set up, what is missing, this week's numbers, the hook addresses and the settings. */
  async status(req, res) {
    res.json(await callingStatus(await findSite(req.params.id)));
  },

  /** GET /backend-settings — the n8n address and secret for the panel's backend .env (admins; audited). */
  async backendSettings(req, res) {
    const settings = await backendSettings(await findSite(req.params.id), req.actor);
    res.set('Cache-Control', 'no-store');
    res.json(settings);
  },

  /** PUT /profile — calling hours, attempts, categories, follow-ups, the fallback line. */
  async saveProfile(req, res) {
    const site = await findSite(req.params.id);
    res.json({ profile: await saveProfile(site, req.body ?? {}, req.actor) });
  },

  /** POST /purposes/draft `{ name, audience?, opening?, brief? }` — "Write with AI": a suggestion, nothing saved. */
  /** POST /personas/suggest `{ names, groups? }` — the groups each agent name suits, for the screen to fill in. */
  async suggestPersonaGroups(req, res) {
    res.json(await suggestAgentGroups(await findSite(req.params.id), req.body ?? {}));
  },

  async draftPurpose(req, res) {
    res.json(await draftPurpose(await findSite(req.params.id), req.body ?? {}));
  },

  /** GET /calls?status= — newest first. */
  async calls(req, res) {
    const site = await findSite(req.params.id);
    const text = (value) => (typeof value === 'string' ? value.slice(0, 100) : '');
    // `?status=&q=&page=&pageSize=`: one page of the search, newest first
    res.json(await listCalls(site, { status: text(req.query.status) || null, q: text(req.query.q), page: req.query.page, pageSize: req.query.pageSize }));
  },

  async call(req, res) {
    res.json(await getCall(await findSite(req.params.id), req.params.callId));
  },

  /** POST /calls/:callId/call-now — dial a scheduled call now, or try a failed one again. */
  async callNow(req, res) {
    const site = await findSite(req.params.id);
    res.json({ ...(await callNow(site, req.params.callId)), call: await getCall(site, req.params.callId) });
  },

  async cancel(req, res) {
    const site = await findSite(req.params.id);
    res.json(await cancelCall(site, req.params.callId, req.actor));
  },

  /**
   * POST /calls/:callId/sync (and the older /refresh) — read a finished Muktam call again where something is
   * missing, and send its panel remark if it never arrived. `{ call, done }`, `done` in words.
   */
  async sync(req, res) {
    res.json(await syncCall(await findSite(req.params.id), req.params.callId, req.actor));
  },

  /** GET /callbacks — the advisor callbacks customers agreed, newest first. */
  async callbacks(req, res) {
    res.json({ callbacks: await listCallbacks(await findSite(req.params.id)) });
  },

  /** POST /callbacks/:callbackId/(cancel|now) — "Now" connects the advisor at once (a real call). */
  async callbackAction(req, res) {
    res.json({ callback: await actOnCallback(await findSite(req.params.id), req.params.callbackId, req.params.action, req.actor) });
  },

  /** GET /suggestions — what the review agent proposes, open ones first. */
  async suggestions(req, res) {
    res.json({ suggestions: await listSuggestions(await findSite(req.params.id)) });
  },

  /** POST /review — "Review now": read the answered calls not read yet and propose fixes. */
  async review(req, res) {
    res.json(await runReview(await findSite(req.params.id), { actor: req.actor }));
  },

  /** POST /suggestions/:suggestionId/(accept|done|dismiss) */
  async decide(req, res) {
    res.json({ suggestion: await decideSuggestion(await findSite(req.params.id), req.params.suggestionId, req.params.action, req.actor) });
  },

  /** POST /sync — every recent panel remark that has not arrived, sent again (the page's Sync button). */
  async syncAll(req, res) {
    res.json(await syncPending(await findSite(req.params.id), req.actor));
  },

  /** POST /test `{ phone, name?, category?, purpose?, pincode? }` — a real call to a person's own phone, any time. */
  async test(req, res) {
    const site = await findSite(req.params.id);
    const { phone, name, category, purpose, pincode } = req.body ?? {};
    // With a call purpose the test rings as that list would be called: its opening line and its brief; with a
    // PIN code, in the language a lead from there would hear
    // No message: a note like "Test call from RankScope" was read to the agent as what the customer wrote
    const result = await receiveEnquiry(site, { phone, name, category, purpose, pincode }, { source: 'test', actor: req.actor, test: true });
    res.json({ ...result, call: result.callId ? await getCall(site, result.callId) : null });
  },

  async knowledge(req, res) {
    res.json({ passages: await listKnowledge(await findSite(req.params.id)) });
  },

  /** POST /knowledge/build — rebuild from the latest crawl and Brand → Facts. */
  async buildKnowledge(req, res) {
    const site = await findSite(req.params.id);
    const built = await buildKnowledge(site, req.actor);
    res.json({ built, passages: await listKnowledge(site) });
  },

  async addKnowledge(req, res) {
    res.status(201).json(await addKnowledge(await findSite(req.params.id), req.body ?? {}, req.actor));
  },

  /** POST /knowledge/page `{ url, enabled }` — a whole page's passages on or off (url null: the site-wide ones). */
  async knowledgePage(req, res) {
    res.json(await setPageEnabled(await findSite(req.params.id), req.body ?? {}, req.actor));
  },

  /** GET /knowledge/export — the switched-on knowledge as one text file, for Muktam's Files. */
  async exportKnowledge(req, res) {
    res.json(await exportKnowledge(await findSite(req.params.id)));
  },

  async updateKnowledge(req, res) {
    res.json(await updateKnowledge(await findSite(req.params.id), req.params.passageId, req.body ?? {}, req.actor));
  },

  async removeKnowledge(req, res) {
    res.json(await removeKnowledge(await findSite(req.params.id), req.params.passageId, req.actor));
  },

  /** POST /knowledge/lookup `{ query, category? }` — what the agent would find for a question. */
  async lookup(req, res) {
    const site = await findSite(req.params.id);
    res.json(await lookup(site, { query: req.body?.query, category: req.body?.category ?? '' }));
  },
};
