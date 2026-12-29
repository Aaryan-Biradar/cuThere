// Persist the original extraction before processing any sibling event. A retry
// must not depend on a model returning the same events in the same order.
export function createSnapshotStore(db) {
    async function load(postId) {
        const result = await db.execute({
            sql: 'SELECT events, complete FROM EVENT_EXTRACTION_SNAPSHOT WHERE post_id = ?',
            args: [postId],
        });
        if (!result.rows.length) return null;
        const row = result.rows[0];
        let events;
        try {
            events = JSON.parse(row.events);
            if (!Array.isArray(events)) throw new Error('expected an array');
        } catch (error) {
            throw new Error(`Invalid extraction snapshot for ${postId}: ${error.message}`);
        }
        return { events, complete: Number(row.complete) === 1 };
    }

    return {
        async initialize() {
            await db.execute(`CREATE TABLE IF NOT EXISTS EVENT_EXTRACTION_SNAPSHOT (
                post_id TEXT PRIMARY KEY, events TEXT NOT NULL, complete INTEGER NOT NULL DEFAULT 0
            )`);
        },
        load,
        async saveIfAbsent(postId, events) {
            if (!Array.isArray(events)) throw new Error('Extraction must be an array');
            await db.execute({
                sql: 'INSERT OR IGNORE INTO EVENT_EXTRACTION_SNAPSHOT (post_id, events) VALUES (?, ?)',
                args: [postId, JSON.stringify(events)],
            });
            return load(postId);
        },
        async markComplete(postId) {
            await db.execute({
                sql: 'UPDATE EVENT_EXTRACTION_SNAPSHOT SET complete = 1 WHERE post_id = ?',
                args: [postId],
            });
        },
    };
}
