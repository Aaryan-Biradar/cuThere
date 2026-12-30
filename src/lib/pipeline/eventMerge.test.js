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

test('older duplicate cannot replace known newer details but can fill missing fields', async () => {
  const db = createClient({ url: 'file::memory:' });
  try {
    await db.execute(`CREATE TABLE EVENT (event_id TEXT PRIMARY KEY, event_title TEXT, event_description TEXT,
      event_date TEXT, event_time TEXT, event_location TEXT, displayUrl TEXT, postUrl TEXT, post_timestamp TEXT, updated_at TEXT)`);
    await db.execute({ sql: `INSERT INTO EVENT (event_id,event_title,event_description,event_date,event_time,event_location,post_timestamp)
      VALUES (?,?,?,?,?,?,?)`, args: ['event','CUSEC 2027','Conference','2099-01-07','Time TBA','Montréal','2098-12-15T00:00:00Z'] });
    await applyMerge({ db, survivorEventId: 'event',
      merged: { eventName: 'Career Fair', description: 'Fair only', date: '2099-01-08', time: '9AM - 5PM', location: 'Other city' },
      contributingPost: { postTimestamp: '2098-12-01T00:00:00Z' } });
    const { rows: [row] } = await db.execute("SELECT * FROM EVENT WHERE event_id = 'event'");
    assert.equal(row.event_title, 'CUSEC 2027');
    assert.equal(row.event_description, 'Conference');
    assert.equal(row.event_date, '2099-01-07');
    assert.equal(row.event_time, '9AM - 5PM');
    assert.equal(row.event_location, 'Montréal');
    await applyMerge({ db, survivorEventId: 'event', merged: { location: 'New venue' },
      contributingPost: { postTimestamp: '2098-12-20T00:00:00Z' } });
    const { rows: [updated] } = await db.execute("SELECT event_location FROM EVENT WHERE event_id = 'event'");
    assert.equal(updated.event_location, 'New venue');
  } finally { db.close(); }
});
