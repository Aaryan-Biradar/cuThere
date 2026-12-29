import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { createSnapshotStore } from './extractionSnapshot.js';

test('snapshot survives retries with the original event ordering', async () => {
    const db = createClient({ url: 'file::memory:' });
    try {
        const store = createSnapshotStore(db);
        await store.initialize();
        assert.equal(await store.load('post'), null);
        const events = [{ eventName: 'A' }, { eventName: 'B' }];
        assert.deepEqual(await store.saveIfAbsent('post', events), { events, complete: false });
        assert.deepEqual((await store.saveIfAbsent('post', [...events].reverse())).events, events);
        await store.markComplete('post');
        assert.equal((await store.load('post')).complete, true);
        await db.execute({ sql: 'UPDATE EVENT_EXTRACTION_SNAPSHOT SET events = ? WHERE post_id = ?', args: ['{}', 'post'] });
        await assert.rejects(() => store.load('post'), /Invalid extraction snapshot/);
    } finally {
        db.close();
    }
});
