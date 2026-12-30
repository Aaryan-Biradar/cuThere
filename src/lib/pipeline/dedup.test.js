import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { findCandidates, isSameAccountCandidate } from './dedup.js';

test('same-day ski follow-up reaches duplicate confirmation despite different title', () => {
    assert.equal(isSameAccountCandidate('Egyptian Students Association Ski Event', '11th Annual Ski Trip', '2027-01-22', '2027-01-22'), true);
});

test('finds an active multi-day event when a follow-up falls inside its range', async () => {
    const db = createClient({ url: 'file::memory:' });
    for (const sql of [
        'CREATE TABLE EVENT (event_id TEXT, event_title TEXT, event_description TEXT, event_date TEXT, event_time TEXT, event_location TEXT, displayUrl TEXT, postUrl TEXT, post_timestamp TEXT)',
        'CREATE TABLE HOSTS (event_id TEXT, org_id TEXT)',
        'CREATE TABLE ORGANIZATION (org_id TEXT)',
        'CREATE TABLE CATEGORIZED_AS (event_id TEXT, category_id TEXT)',
        'CREATE TABLE CATEGORY (category_id TEXT, category_name TEXT)',
        'CREATE TABLE IGNORED_POST (post_id TEXT)',
        "INSERT INTO EVENT (event_id,event_title,event_date,event_time) VALUES ('conference','Rise Up Conference','2099-12-29 - 2100-01-01','Time TBA')",
        "INSERT INTO HOSTS VALUES ('conference','cco')",
        "INSERT INTO ORGANIZATION VALUES ('cco')",
    ]) await db.execute(sql);
    const result = await findCandidates({ incoming: { eventName: 'Rise Up' }, hostUsernames: ['cco'], normalizedDate: '2099-12-31' }, db);
    assert.deepEqual(result.sameAccount.map((event) => event.event_id), ['conference']);
    db.close();
});

test('generic words alone or a different day do not broaden the prefilter', () => {
    assert.equal(isSameAccountCandidate('Egyptian Students Association Ski Event', 'Students Night', '2027-01-22', '2027-01-22'), false);
    assert.equal(isSameAccountCandidate('Egyptian Students Association Ski Event', '11th Annual Ski Trip', '2027-01-22', '2027-01-23'), false);
});
