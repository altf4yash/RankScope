import { act, ask, assistantBrief, assistantStatus, clearMessages, listMessages } from '../services/assistant/index.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/** `/api/sites/:id/assistant*` (M11): the conversation, a question, a confirmed action, the opening brief. */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

/** The socket room a request's live status goes to; the screen joins it with the same id. */
export const assistantRoom = (requestId) => `assistant:${requestId}`;

export const assistantController = {
  /** GET / — the person's conversation, whether the assistant can answer, and what needs them. */
  async state(req, res) {
    const site = await findSite(req.params.id);
    const [messages, status, brief] = await Promise.all([listMessages(site, req.actor), assistantStatus(site), assistantBrief(site)]);
    res.json({ messages, status, brief });
  },

  /** POST /ask `{ message, screen, fields, requestId? }` — one question; live status on the request's socket room. */
  async ask(req, res) {
    const site = await findSite(req.params.id);
    const io = req.app.get('io');
    const requestId = /^[a-z0-9-]{8,64}$/i.test(String(req.body?.requestId ?? '')) ? req.body.requestId : null;
    const message = await ask(site, req.actor, req.body ?? {}, {
      onStep: (step) => {
        if (io && requestId) io.to(assistantRoom(requestId)).emit('assistant:step', step);
      },
    });
    res.json({ message, status: await assistantStatus(site) });
  },

  /** POST /act `{ type, params }` — an action the person confirmed (an editor's, like the screens' buttons). */
  async act(req, res) {
    const site = await findSite(req.params.id);
    res.json(await act(site, req.actor, req.body ?? {}, req.app.get('io')));
  },

  /** DELETE / — clears the person's conversation on this site. */
  async clear(req, res) {
    const site = await findSite(req.params.id);
    res.json(await clearMessages(site, req.actor));
  },
};
