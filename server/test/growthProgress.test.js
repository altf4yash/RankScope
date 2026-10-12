import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { growthProgress } from '../src/services/marketing/tools/growth.js';

/** M10: a growth plan is followed against real numbers, not left as a plan. */

describe('growth progress', () => {
  const output = { realityCheck: [{ platform: 'instagram', now: 1000, range90: [900, 1500] }, { platform: 'linkedin', now: null, range90: [100, 200] }] };

  test('ahead, on track or behind against a straight line to the low end of the 90-day range', () => {
    const at = (followers) => growthProgress(output, { instagram: followers }, { createdAt: '2026-09-12T00:00:00Z', now: new Date('2026-10-12T00:00:00Z') }).platforms[0];
    // 30 days in: the line says 1000 + 900 × 30/90 = 1300
    assert.equal(at(1300).expected, 1300);
    assert.equal(at(1300).status, 'on track');
    assert.equal(at(1500).status, 'ahead');
    assert.equal(at(1100).status, 'behind');
  });

  test('no numbers is said, and the first week is too early to call', () => {
    const early = growthProgress(output, { instagram: 1001 }, { createdAt: '2026-10-10T00:00:00Z', now: new Date('2026-10-12T00:00:00Z') });
    assert.equal(early.platforms[0].status, 'early');
    assert.equal(early.platforms[1].status, 'unknown');
  });
});
