import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { createSnapshotStore } from './extractionSnapshot.js';
import { processPost } from './main.js';

test('stores each explicit listed date as a separate event', async () => {
    const database = createClient({ url: 'file::memory:' });
    try {
        await database.execute('CREATE TABLE EVENT (event_id TEXT PRIMARY KEY)');
        await database.execute('CREATE TABLE IGNORED_POST (post_id TEXT PRIMARY KEY)');
        const snapshots = createSnapshotStore(database);
        await snapshots.initialize();
        const written = [];
        const options = {
            database,
            fetchImage: async () => new Response(new Uint8Array([1]), {headers:{'content-type':'image/png; charset=binary'}}),
            classify: async (_image, _caption, _timestamp, type) => { assert.equal(type, 'image/png'); return true; },
            extract: async (_image, _caption, _timestamp, type) => { assert.equal(type, 'image/png'); return [{eventName:'Club', date:'January 5, 12, 2099', time:'All day'}]; },
            candidatesFor: async () => ({sameAccount:[], crossAccount:[]}),
            upload: async () => ({url:'https://example.test/flyer'}),
            retry: async fn => fn(),
            writeEvent: async (event, id) => { written.push([id, event.date]); await database.execute({sql:'INSERT INTO EVENT VALUES (?)',args:[id]}); },
        };
        const post = {id:'listed',timestamp:'2098-12-01T12:00:00Z',displayUrl:'https://example.test/flyer',ownerUsername:'club',url:'https://example.test/post'};
        assert.equal(await processPost(post, snapshots, options), 'inserted');
        assert.deepEqual(written, [['listed','2099-01-05'], ['listed:event:1','2099-01-12']]);
        assert.equal(await processPost(post, snapshots, options), 'existing');
    } finally { database.close(); }
});

test('resumes a partially written multi-event post without duplicates or expired events', async () => {
    const database = createClient({ url: 'file::memory:' });
    try {
        await database.execute('CREATE TABLE EVENT (event_id TEXT PRIMARY KEY)');
        await database.execute('CREATE TABLE IGNORED_POST (post_id TEXT PRIMARY KEY)');
        const snapshots = createSnapshotStore(database);
        await snapshots.initialize();
        let extractions = 0;
        let failSecond = true;
        const options = {
            database,
            fetchImage: async () => new Response(new Uint8Array([1]), {headers:{'content-type':'image/jpeg'}}),
            classify: async () => true,
            extract: async () => { extractions++; return [
                {eventName:'First', date:'2099-01-01', time:'All day'},
                {eventName:'Second', date:'2099-01-02', time:'All day'},
                {eventName:'Past', date:'2000-01-01', time:'All day'},
            ]; },
            candidatesFor: async () => ({sameAccount:[], crossAccount:[]}),
            upload: async () => ({url:'https://example.test/flyer'}),
            retry: async fn => fn(),
            writeEvent: async (_event, id) => {
                if (id.endsWith(':1') && failSecond) { failSecond = false; throw new Error('simulated write failure'); }
                await database.execute({sql:'INSERT INTO EVENT (event_id) VALUES (?)', args:[id]});
            },
        };
        const post = {id:'123',timestamp:'2098-12-01T12:00:00Z',displayUrl:'https://example.test/flyer',ownerUsername:'club',url:'https://example.test/post'};
        await assert.rejects(() => processPost(post,snapshots,options), /simulated write failure/);
        assert.equal((await snapshots.load('123')).complete, false);
        await processPost(post,snapshots,options);
        assert.equal(extractions, 1);
        assert.equal((await snapshots.load('123')).complete, true);
        const rows = await database.execute('SELECT event_id FROM EVENT ORDER BY event_id');
        assert.deepEqual(rows.rows.map(r => r.event_id), ['123','123:event:1']);
        assert.equal(await processPost(post,snapshots,options), 'existing');
    } finally { database.close(); }
});

test('a merged sibling does not suppress a second event in the same post', async () => {
    const database = createClient({ url: 'file::memory:' });
    try {
        await database.execute('CREATE TABLE EVENT (event_id TEXT PRIMARY KEY)');
        await database.execute('CREATE TABLE IGNORED_POST (post_id TEXT PRIMARY KEY)');
        await database.execute("INSERT INTO EVENT VALUES ('survivor')");
        const snapshots = createSnapshotStore(database);
        await snapshots.initialize();
        const options = {
            database,
            fetchImage: async () => new Response(new Uint8Array([1]), {headers:{'content-type':'image/jpeg'}}),
            classify: async () => true,
            extract: async () => [{eventName:'First',date:'2099-01-01',time:'All day'}, {eventName:'Second',date:'2099-01-02',time:'All day'}],
            candidatesFor: async ({incoming}) => ({sameAccount: incoming.eventName === 'First' ? [{event_id:'survivor',path:'same',event_date:'2099-01-01',event_time:'All day',post_timestamp:'2025-01-01',postUrl:'https://example.test/other'}] : [],crossAccount:[]}),
            detectDuplicate: async () => ({isDuplicate:true,matchedEventId:'survivor',confidence:1,merged:{date:'2099-01-01',time:'All day'}}),
            upload: async () => ({url:'https://example.test/flyer'}),
            retry: async fn => fn(),
            mergeEvent: async ({contributingPost}) => database.execute({sql:'INSERT INTO IGNORED_POST VALUES (?)',args:[contributingPost.postId]}),
            writeEvent: async (_event,id) => database.execute({sql:'INSERT INTO EVENT VALUES (?)',args:[id]}),
        };
        const post={id:'post',timestamp:'2098-12-01T12:00:00Z',displayUrl:'https://example.test/flyer',ownerUsername:'club',url:'https://example.test/post'};
        await processPost(post,snapshots,options);
        assert.deepEqual((await database.execute('SELECT event_id FROM EVENT ORDER BY event_id')).rows.map(r=>r.event_id),['post:event:1','survivor']);
        assert.deepEqual((await database.execute('SELECT post_id FROM IGNORED_POST')).rows.map(r=>r.post_id),['post']);
    } finally { database.close(); }
});

test('defers a suspiciously distant extracted date before saving or inserting', async () => {
    const database = createClient({ url: 'file::memory:' });
    try {
        await database.execute('CREATE TABLE EVENT (event_id TEXT PRIMARY KEY)');
        await database.execute('CREATE TABLE IGNORED_POST (post_id TEXT PRIMARY KEY)');
        const snapshots = createSnapshotStore(database);
        await snapshots.initialize();
        const post = { id: 'old', timestamp: '2026-10-12T17:27:17Z', displayUrl: 'https://example.test/flyer' };
        await assert.rejects(() => processPost(post, snapshots, {
            database, fetchImage: async () => new Response(new Uint8Array([1]), { headers: { 'content-type': 'image/jpeg' } }),
            classify: async () => true, extract: async () => [{ eventName: 'Old schedule', date: '2027-10-20' }], retry: async fn => fn(),
        }), /needs review/);
        assert.equal(await snapshots.load('old'), null);
        assert.equal((await database.execute('SELECT event_id FROM EVENT')).rows.length, 0);
    } finally { database.close(); }
});
