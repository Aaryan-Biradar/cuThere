import test from 'node:test';
import assert from 'node:assert/strict';
import { isSameAccountCandidate } from './dedup.js';

test('same-day ski follow-up reaches duplicate confirmation despite different title', () => {
    assert.equal(isSameAccountCandidate('Egyptian Students Association Ski Event', '11th Annual Ski Trip', '2027-01-22', '2027-01-22'), true);
});

test('generic words alone or a different day do not broaden the prefilter', () => {
    assert.equal(isSameAccountCandidate('Egyptian Students Association Ski Event', 'Students Night', '2027-01-22', '2027-01-22'), false);
    assert.equal(isSameAccountCandidate('Egyptian Students Association Ski Event', '11th Annual Ski Trip', '2027-01-22', '2027-01-23'), false);
});
