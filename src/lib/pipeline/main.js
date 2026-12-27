import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { put } from '@vercel/blob';
import { scrapeLatestPost } from './scraper.js';
import { isEvent, analyzeFlyer, findDuplicateAndMerge } from './ai.js';
import { insertEventToDatabase, normalizeEventDate } from './eventInsert.js';
import { findCandidates, SAME_ACCOUNT_CONFIRM_MIN, CROSS_ACCOUNT_CONFIRM_MIN } from './dedup.js';
import { applyMerge } from './eventMerge.js';
import { withRetry, isDailyQuotaExceeded } from './retry.js';
import { buildHosts } from './hosts.js';
import { isEventActive } from '../client/eventSchedule.js';
import db from '../server/db.js';

async function processPost(post) {
    const postId = String(post.id);
    const existing = await db.execute({
        sql: 'SELECT event_id FROM EVENT WHERE event_id = ? UNION SELECT post_id FROM IGNORED_POST WHERE post_id = ?',
        args: [postId, postId],
    });
    if (existing.rows.length) return 'existing';

    if (!post.displayUrl) throw new Error('Missing flyer URL');
    let imageResponse;
    try {
        imageResponse = await fetch(post.displayUrl, { signal: AbortSignal.timeout(30000) });
    } catch (error) {
        const fallbackUrl = new URL(post.displayUrl);
        if (!/^instagram\.[a-z0-9-]+\.fna\.fbcdn\.net$/i.test(fallbackUrl.hostname)) throw error;
        fallbackUrl.hostname = 'scontent.cdninstagram.com';
        imageResponse = await fetch(fallbackUrl, { signal: AbortSignal.timeout(30000) });
    }
    if (!imageResponse.ok) throw new Error(`Flyer fetch failed (${imageResponse.status})`);
    const mimeType = imageResponse.headers.get('content-type') || '';
    if (!mimeType.startsWith('image/')) throw new Error('Flyer response is not an image');
    const imageBuffer = await imageResponse.arrayBuffer();
    if (!imageBuffer.byteLength) throw new Error('Empty flyer image');

    const eventCheck = await withRetry(() => isEvent(imageBuffer, post.caption, post.timestamp));
    if (!eventCheck) {
        await db.execute({ sql: 'INSERT OR IGNORE INTO IGNORED_POST (post_id) VALUES (?)', args: [postId] });
        return 'nonEvent';
    }

    const eventData = await withRetry(() => analyzeFlyer(imageBuffer, post.caption, post.timestamp));
    eventData.date = normalizeEventDate(post.timestamp, eventData.date);
    console.log(`   Analyzed: ${eventData.eventName} | ${eventData.date} | ${eventData.time}`);
    if (!isEventActive(eventData)) return 'expiredOrUnknown';

    const hostUsernames = buildHosts(post.ownerUsername, post.ownerFullName, post.coauthorProducers).map((host) => host.username);
    const { sameAccount, crossAccount } = await findCandidates({ incoming: eventData, hostUsernames, normalizedDate: eventData.date });
    const candidates = [...sameAccount, ...crossAccount];
    let dedup = { isDuplicate: false };
    if (candidates.length) {
        dedup = await withRetry(() => findDuplicateAndMerge({
            incoming: { ...eventData, description: post.caption, hosts: hostUsernames, post_timestamp: post.timestamp },
            candidates,
        }));
    }
    const matched = candidates.find((candidate) => candidate.event_id === dedup.matchedEventId);
    const threshold = matched?.path === 'cross' ? CROSS_ACCOUNT_CONFIRM_MIN : SAME_ACCOUNT_CONFIRM_MIN;
    const shouldMerge = dedup.isDuplicate && matched && dedup.confidence >= threshold;
    // Rate-limit and dedup calls can take time. Recheck before storing the event.
    if (!isEventActive(eventData)) return 'expiredOrUnknown';

    let permanentImageUrl = null;
    if (!shouldMerge || !matched.post_timestamp || post.timestamp > matched.post_timestamp) {
        const blob = await put(`event-flyers/${postId}`, imageBuffer, {
            access: 'public', contentType: mimeType, allowOverwrite: true,
            token: process.env.BLOB_READ_WRITE_TOKEN,
        });
        permanentImageUrl = blob.url;
    }
    const metadata = {
        postId,
        ownerUsername: post.ownerUsername,
        ownerFullName: post.ownerFullName,
        coauthorProducers: post.coauthorProducers,
        displayUrl: permanentImageUrl,
        caption: post.caption,
        postUrl: post.url,
        postTimestamp: post.timestamp,
    };
    if (shouldMerge) {
        console.log(`   Merging into ${matched.event_id} (confidence ${dedup.confidence})`);
        const merged = { ...dedup.merged };
        // The model must not invent a date or time during deduplication.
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
        await applyMerge({ db, survivorEventId: matched.event_id, merged, contributingPost: metadata });
        return 'merged';
    }
    await insertEventToDatabase(eventData, postId, metadata);
    return 'inserted';
}

async function runPipeline() {
    const lookbackDays = Number(process.env.SCRAPE_LOOKBACK_DAYS || 180);
    if (!Number.isFinite(lookbackDays) || lookbackDays <= 0) throw new Error('Invalid scrape lookback');
    const cutoff = Date.now() - lookbackDays * 86400000;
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
            const result = await processPost(post);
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
    if (counts.failures) process.exitCode = 1;
}

runPipeline().catch((error) => {
    console.error('Pipeline failed:', error.message);
    process.exitCode = 1;
});
