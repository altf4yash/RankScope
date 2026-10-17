import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { explainPublishError, platformError } from '../src/services/marketing/publishing/explain.js';
import { summarize } from '../src/services/marketing/publishing/index.js';

/** A publishing failure in words: what went wrong, why, what to do. Messages are as n8n passed them on. */

// Exactly as stored on 2026-10-17
const INVALIDATED = 'n8n: Facebook: 400 - "{\\"error\\":{\\"message\\":\\"Error validating access token: The session has been invalidated because the user changed their password or Facebook has changed the session for security reasons.\\",\\"type\\":\\"OAuthException\\",\\"code\\":190,\\"error_subcode\\":460,\\"fbtrace_id\\":\\"AC8KViOzRShBy8DjcpP8dBp\\"}}"';
const PROFILE = 'n8n: Facebook: 400 - "{\\"error\\":{\\"message\\":\\"(#100) Tried accessing nonexisting field (access_token)\\",\\"type\\":\\"OAuthException\\",\\"code\\":100,\\"fbtrace_id\\":\\"ARM59OSUSIEd_YQXYcRl6s3\\"}}"';

describe('publishing failures, explained (pure)', () => {
  test('reads the platform\'s own message and codes out of the escaped JSON', () => {
    assert.deepEqual(platformError(PROFILE), { message: '(#100) Tried accessing nonexisting field (access_token)', code: 100, subcode: null });
    assert.deepEqual([platformError(INVALIDATED).code, platformError(INVALIDATED).subcode], [190, 460]);
  });

  test('a cancelled Meta token: say why (password changed) and how to replace it', () => {
    const help = explainPublishError(INVALIDATED);
    assert.equal(help.title, 'The Meta access token stopped working');
    assert.match(help.why, /changed their Facebook password/);
    assert.match(help.steps.join(' '), /System User token/);
    assert.match(help.steps.join(' '), /Replace.*Rebuild in n8n/);
    assert.equal(help.link, 'publishing');
  });

  test('a personal profile gets no posting token: say so, and what to do instead', () => {
    const help = explainPublishError(PROFILE);
    assert.equal(help.title, 'This Facebook ID is not a Page the token can post to');
    assert.match(help.why, /personal profile/);
    assert.match(help.steps[0], /share the Page's post/);
    assert.equal(help.platformSays, '(#100) Tried accessing nonexisting field (access_token)');
  });

  test('a wrong ID is not mistaken for a missing permission, though Facebook\'s words mention both', () => {
    const missing = 'n8n: Facebook: 400 - "{\\"error\\":{\\"message\\":\\"Unsupported post request. Object with ID \'123\' does not exist, cannot be loaded due to missing permissions, or does not support this operation.\\",\\"code\\":100,\\"error_subcode\\":33}}"';
    assert.equal(explainPublishError(missing).title, 'Facebook cannot find this account');
    const permission = 'n8n: Instagram: 400 - "{\\"error\\":{\\"message\\":\\"(#10) Application does not have permission for this action. Requires instagram_content_publish\\",\\"code\\":10}}"';
    assert.equal(explainPublishError(permission).title, 'The Meta token is missing the instagram_content_publish permission');
  });

  test('other platforms, n8n itself, and the unsure case', () => {
    assert.match(explainPublishError('n8n: LinkedIn: 401 - {"status":401,"serviceErrorCode":65601,"message":"The token used in the request has been revoked by the user"}').title, /LinkedIn sign-in in n8n has expired/);
    assert.match(explainPublishError('n8n: YouTube: 403 - quotaExceeded').title, /daily upload allowance/);
    assert.match(explainPublishError('n8n answered 404. The workflow is not active, or the webhook path is wrong.').title, /not listening/);
    assert.match(explainPublishError('n8n did not report back within an hour. Check the workflow\'s executions before retrying, or it could post twice.').title, /Unsure whether it went out/);
    assert.match(explainPublishError('n8n: Facebook: Video download failed with: HTTP error code 403').title, /could not download/);
  });

  test('a message we do not recognise is left as it is', () => {
    assert.equal(explainPublishError('Token expired'), null);
    assert.equal(explainPublishError(''), null);
  });

  test('the piece carries the short reason; the delivery keeps the platform\'s words', () => {
    const summary = summarize([
      { status: 'published', publishedAt: new Date().toISOString(), channelId: 'a' },
      { status: 'publish_failed', error: PROFILE, channelId: 'b' },
    ]);
    assert.equal(summary.error, '1 of 2 destinations posted, 1 failed: This Facebook ID is not a Page the token can post to');
  });
});
