import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { put } from '@vercel/blob';
import { scrapeLatestPost } from './scraper.js';
import { isEvent, analyzeFlyer, findDuplicateAndMerge } from './ai.js';
import { insertEventToDatabase, normalizeEventDate, expandExplicitDates } from './eventInsert.js';
import { findCandidates, SAME_ACCOUNT_CONFIRM_MIN, CROSS_ACCOUNT_CONFIRM_MIN } from './dedup.js';
import { applyMerge } from './eventMerge.js';
import { withRetry, isDailyQuotaExceeded } from './retry.js';
import { buildHosts } from './hosts.js';
import { isEventActive } from '../client/eventSchedule.js';
import { createSnapshotStore } from './extractionSnapshot.js';
import db from '../server/db.js';

function rejectDistantDates(events, timestamp) {
    const published = Date.parse(timestamp);
    if (events.some(event => {
        const start = /^\d{4}-\d{2}-\d{2}/.exec(event.date)?.[0];
        return start && Date.parse(`${start}T00:00:00Z`) - published > 300 * 86400000;
    })) throw new Error('Event date is over 300 days after the post and needs review');
}

export async function processPost(post, snapshotStore, {
    database = db, fetchImage = fetch, classify = isEvent, extract = analyzeFlyer,
    candidatesFor = findCandidates, detectDuplicate = findDuplicateAndMerge,
    writeEvent = insertEventToDatabase, mergeEvent = applyMerge,
    upload = put, retry = withRetry,
} = {}) {
    const postId = String(post.id);

    let snapshot = await snapshotStore.load(postId);
    if (snapshot && snapshot.complete) {
        return 'existing';
    }

    let events = snapshot?.events || (Array.isArray(snapshot) ? snapshot : null);
    let imageBuffer = null;
    let mimeType = '';

    if (!events) {
        const existing = await database.execute({
            sql: 'SELECT event_id FROM EVENT WHERE event_id = ? UNION SELECT post_id FROM IGNORED_POST WHERE post_id = ?',
            args: [postId, postId],
        });
        if (existing.rows.length) return 'existing';

        if (!post.displayUrl) throw new Error('Missing flyer URL');
        let imageResponse;
        try {
            imageResponse = await fetchImage(post.displayUrl, { signal: AbortSignal.timeout(30000) });
        } catch (error) {
            const fallbackUrl = new URL(post.displayUrl);
            if (!/^instagram\.[a-z0-9-]+\.fna\.fbcdn\.net$/i.test(fallbackUrl.hostname)) throw error;
            fallbackUrl.hostname = 'scontent.cdninstagram.com';
            imageResponse = await fetchImage(fallbackUrl, { signal: AbortSignal.timeout(30000) });
        }
        if (!imageResponse.ok) throw new Error(`Flyer fetch failed (${imageResponse.status})`);
        mimeType = (imageResponse.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (!mimeType.startsWith('image/')) throw new Error('Flyer response is not an image');
        imageBuffer = await imageResponse.arrayBuffer();
        if (!imageBuffer.byteLength) throw new Error('Empty flyer image');

        const eventCheck = await retry(() => classify(imageBuffer, post.caption, post.timestamp, mimeType));
        if (!eventCheck) {
            await database.execute({ sql: 'INSERT OR IGNORE INTO IGNORED_POST (post_id) VALUES (?)', args: [postId] });
            return 'nonEvent';
        }

        const rawEvents = await retry(() => extract(imageBuffer, post.caption, post.timestamp, mimeType));
        events = (Array.isArray(rawEvents) ? rawEvents : [rawEvents]).flatMap(expandExplicitDates).map((eventData) => {
            eventData.date = normalizeEventDate(post.timestamp, eventData.date);
            return eventData;
        });

        // Very distant dates may be an invented year. Defer the whole post for
        // review instead of persisting a potentially expired event as future.
        rejectDistantDates(events, post.timestamp);

        if (!events.length) throw new Error('No events extracted from flyer');

        snapshot = await snapshotStore.saveIfAbsent(postId, events);
        events = snapshot.events;
    }

    if (!Array.isArray(events) || !events.length) throw new Error('Empty extraction snapshot');
    rejectDistantDates(events, post.timestamp);
    let resultCategory = 'expiredOrUnknown';
    let insertedCount = 0;
    let mergedCount = 0;
    let existingSubCount = 0;
    let expiredSubCount = 0;

    for (let i = 0; i < events.length; i++) {
        const eventData = events[i];
        const derivedEventId = i === 0 ? postId : `${postId}:event:${i}`;

        const eventExisting = await database.execute({
            sql: 'SELECT event_id FROM EVENT WHERE event_id = ? UNION SELECT post_id FROM IGNORED_POST WHERE post_id = ?',
            args: [derivedEventId, derivedEventId],
        });
        if (eventExisting.rows.length) {
            existingSubCount++;
            continue;
        }

        console.log(`   Analyzed: ${eventData.eventName} | ${eventData.date} | ${eventData.time}`);
        if (!isEventActive(eventData)) {
            expiredSubCount++;
            continue;
        }

        if (!imageBuffer) {
            if (!post.displayUrl) throw new Error('Missing flyer URL');
            let imageResponse;
            try {
                imageResponse = await fetchImage(post.displayUrl, { signal: AbortSignal.timeout(30000) });
            } catch (error) {
                const fallbackUrl = new URL(post.displayUrl);
                if (!/^instagram\.[a-z0-9-]+\.fna\.fbcdn\.net$/i.test(fallbackUrl.hostname)) throw error;
                fallbackUrl.hostname = 'scontent.cdninstagram.com';
                imageResponse = await fetchImage(fallbackUrl, { signal: AbortSignal.timeout(30000) });
            }
            if (!imageResponse.ok) throw new Error(`Flyer fetch failed (${imageResponse.status})`);
            mimeType = (imageResponse.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
            if (!mimeType.startsWith('image/')) throw new Error('Flyer response is not an image');
            imageBuffer = await imageResponse.arrayBuffer();
            if (!imageBuffer.byteLength) throw new Error('Empty flyer image');
        }

        const hostUsernames = buildHosts(post.ownerUsername, post.ownerFullName, post.coauthorProducers).map((host) => host.username);
        const { sameAccount, crossAccount } = await candidatesFor({ incoming: eventData, hostUsernames, normalizedDate: eventData.date });
        const candidates = [...sameAccount, ...crossAccount].filter(candidate => !post.url || candidate.postUrl !== post.url);
        let dedup = { isDuplicate: false };
        if (candidates.length) {
            dedup = await retry(() => detectDuplicate({
                incoming: { ...eventData, description: post.caption, hosts: hostUsernames, post_timestamp: post.timestamp },
                candidates,
            }));
        }
        const matched = candidates.find((candidate) => candidate.event_id === dedup.matchedEventId);
        const threshold = matched?.path === 'cross' ? CROSS_ACCOUNT_CONFIRM_MIN : SAME_ACCOUNT_CONFIRM_MIN;
        const shouldMerge = dedup.isDuplicate && matched && dedup.confidence >= threshold;

        // Deduplication and retries can take long enough for an event to end.
        if (!isEventActive(eventData)) { expiredSubCount++; continue; }
        let permanentImageUrl = null;
        if (!shouldMerge || !matched.post_timestamp || post.timestamp > matched.post_timestamp) {
            const blob = await upload(`event-flyers/${postId}`, imageBuffer, {
                access: 'public', contentType: mimeType, allowOverwrite: true,
                token: process.env.BLOB_READ_WRITE_TOKEN,
            });
            permanentImageUrl = blob.url;
        }
        const metadata = {
            postId: derivedEventId,
            ownerUsername: post.ownerUsername,
            ownerFullName: post.ownerFullName,
            coauthorProducers: post.coauthorProducers,
            displayUrl: permanentImageUrl,
            caption: post.caption,
            postUrl: post.url,
            postTimestamp: post.timestamp,
        };
        // Uploads can also outlast an event; do not insert it after its end.
        if (!isEventActive(eventData)) { expiredSubCount++; continue; }
        if (shouldMerge) {
            console.log(`   Merging into ${matched.event_id} (confidence ${dedup.confidence})`);
            const merged = { ...dedup.merged };
            const newer = !matched.post_timestamp || post.timestamp > matched.post_timestamp;
            const fallback = { date: matched.event_date, time: matched.event_time };
            if (newer) {
                fallback.date = eventData.date;
                fallback.time = eventData.time;
            }
            if (![matched.event_date, eventData.date].includes(merged.date)) merged.date = fallback.date;
            if (![matched.event_time, eventData.time].includes(merged.time)) merged.time = fallback.time;
            if (!isEventActive(merged)) Object.assign(merged, fallback);
            if (!isEventActive(merged)) throw new Error('Duplicate merge produced an expired or unknown schedule');
            await mergeEvent({ db: database, survivorEventId: matched.event_id, merged, contributingPost: metadata });
            mergedCount++;
            resultCategory = 'merged';
        } else {
            await writeEvent(eventData, derivedEventId, metadata);
            insertedCount++;
            resultCategory = 'inserted';
        }
    }

    if (insertedCount > 0) resultCategory = 'inserted';
    else if (mergedCount > 0) resultCategory = 'merged';
    else if (existingSubCount === events.length) resultCategory = 'existing';
    else if (expiredSubCount === events.length) resultCategory = 'expiredOrUnknown';

    await snapshotStore.markComplete(postId);

    return resultCategory;
}

async function runPipeline() {
    const lookbackDays = Number(process.env.SCRAPE_LOOKBACK_DAYS || 180);
    if (!Number.isFinite(lookbackDays) || lookbackDays <= 0) throw new Error('Invalid scrape lookback');
    const cutoff = Date.now() - lookbackDays * 86400000;

    const snapshotStore = createSnapshotStore(db);
    await snapshotStore.initialize();

    const scraped = await scrapeLatestPost();
    const posts = scraped.filter((post) => post.id && post.id !== 'undefined' && Date.parse(post.timestamp) >= cutoff)
        .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    const checkpointFile = process.env.SCRAPE_CHECKPOINT;
    const completed = new Set(checkpointFile && existsSync(checkpointFile)
        ? readFileSync(checkpointFile, 'utf8').split(/\r?\n/).filter(Boolean)
        : []);
    const seen = new Set();
    const counts = { inserted: 0, merged: 0, nonEvent: 0, expiredOrUnknown: 0, existing: 0, failures: 0 };
    console.log(`Processing ${posts.length} posts from the last ${lookbackDays} days.`);
    for (const post of posts) {
        const postId = String(post.id);
        if (completed.has(postId) || seen.has(postId)) continue;
        seen.add(postId);
        try {
            console.log(`Processing post ${postId}`);
            const result = await processPost(post, snapshotStore);
            counts[result]++;
            console.log(`   Result: ${result}`);
            if (checkpointFile) appendFileSync(checkpointFile, `${postId}\n`);
        } catch (error) {
            counts.failures++;
            console.error(`   Post ${postId} failed:`, error.message);
            if (isDailyQuotaExceeded(error)) break;
        }
    }
    console.log(JSON.stringify(counts));
    if (counts.failures || scraped.incomplete) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) runPipeline().catch((error) => {
    console.error('Pipeline failed:', error.message);
    process.exitCode = 1;
});
