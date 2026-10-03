/**
 * Posting by hand: the connector for every platform no service is connected for, and for every piece
 * a service cannot post (a Reel still to be filmed, a landing page for the website).
 *
 * It holds the approved piece until its time, the screen shows it as "due to post", a person copies it
 * to the platform and marks it posted with the link. The approval, the hash check and the history are
 * exactly those of an automated post; only the last step is a person's.
 */
export const manualConnector = {
  id: 'manual',
  label: 'Post by hand',
  capabilities: { oauth: false, channels: false, schedule: true, publishNow: false, cancel: true, status: false, media: ['image', 'video', 'document'], metrics: false },

  supports() {
    return { ok: true };
  },

  async schedule(_context, post) {
    return { externalId: null, url: null, state: 'scheduled', publishAt: post.publishAt };
  },

  async cancel() {},
};
