import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { applyMerge } from './eventMerge.js';

test('a TBD proposal cannot replace a known event time or location', async () => {
  const db = createClient({ url: 'file::memory:' });
  try {
    await db.execute(`CREATE TABLE EVENT (event_id TEXT PRIMARY KEY, event_title TEXT, event_description TEXT,
      event_date TEXT, event_time TEXT, event_location TEXT, displayUrl TEXT, postUrl TEXT, post_timestamp TEXT, updated_at TEXT)`);
    await db.execute("INSERT INTO EVENT (event_id,event_title,event_date,event_time,event_location) VALUES ('event','Concert','2099-01-15','7PM - 9PM','Ottawa')");
    await applyMerge({ db, survivorEventId: 'event', merged: { time: 'Time TBD', location: 'Location TBD' } });
    const result = await db.execute("SELECT event_time, event_location FROM EVENT WHERE event_id = 'event'");
    assert.equal(result.rows[0].event_time, '7PM - 9PM');
    assert.equal(result.rows[0].event_location, 'Ottawa');
  } finally { db.close(); }
});

test('rejects a merge when date safeguards would store an expired schedule', async () => {
  const db = createClient({ url: 'file::memory:' });
  try {
    await db.execute(`CREATE TABLE EVENT (event_id TEXT PRIMARY KEY, event_title TEXT, event_description TEXT,
      event_date TEXT, event_time TEXT, event_location TEXT, displayUrl TEXT, postUrl TEXT, post_timestamp TEXT, updated_at TEXT)`);
    await db.execute("INSERT INTO EVENT (event_id,event_title,event_date,event_time) VALUES ('event','Concert','2000-01-15','7PM - 9PM')");
    await assert.rejects(applyMerge({ db, survivorEventId: 'event', merged: { date: '2099-01-15', time: '7PM - 9PM' }, requireActive: true }), /would store an expired/);
    const result = await db.execute("SELECT event_date FROM EVENT WHERE event_id = 'event'");
    assert.equal(result.rows[0].event_date, '2000-01-15');
  } finally { db.close(); }
});
