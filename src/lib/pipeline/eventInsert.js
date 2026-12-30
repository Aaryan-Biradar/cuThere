import db from '../server/db.js';
import { UNTITLED_EVENT, DATE_TBA, TIME_TBA, LOCATION_TBA } from './placeholders.js';
import { buildHosts, hostLinkStatements, resolveCategoryIds } from './hosts.js';

// Expand only explicitly listed dates. Never invent dates for a recurrence.
export function expandExplicitDates(event) {
    const value = typeof event?.date === 'string' ? event.date.trim() : '';
    const match = /^([a-z]+)\.?\s+(\d{1,2}(?:\s*,\s*\d{1,2})*)\s*,\s*(\d{4})$/i.exec(value);
    if (!match) {
        // A list without a year is normalized later using the post timestamp.
        const parts = value.split(/\s*,\s*/);
        if (parts.length < 2) return [event];
        let month = null;
        const dates = [];
        for (const part of parts) {
            const item = /^(?:([a-z]+)\.?\s+)?(\d{1,2})(?:st|nd|rd|th)?$/i.exec(part);
            if (!item) return [event];
            if (item[1]) month = item[1];
            if (!month || !/^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/i.test(month)) return [event];
            const day = Number(item[2]);
            const monthIndex = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(month.slice(0, 3).toLowerCase());
            const check = new Date(Date.UTC(2000, monthIndex, day));
            if (day < 1 || check.getUTCMonth() !== monthIndex || check.getUTCDate() !== day) return [event];
            dates.push(`${month.slice(0, 3).toLowerCase()} ${day}`);
        }
        return [...new Set(dates)].map(date => ({ ...event, date }));
    }
    const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
    const name = match[1].toLowerCase();
    const month = months.findIndex(item => item === name || item.slice(0, 3) === name);
    const year = Number(match[3]);
    if (month < 0 || year < 1900) return [event];
    const dates = match[2].split(',').map(value => {
        const day = Number(value.trim());
        const date = new Date(Date.UTC(year, month, day));
        return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day
            ? date.toISOString().slice(0, 10) : null;
    });
    if (dates.some(date => !date)) return [event];
    return [...new Set(dates)].map(date => ({ ...event, date }));
}

/**
 * Calculates the correct year for an event based on the post's timestamp.
 * @param {string} postTimestamp - The ISO string from Apify (e.g., "2026-12-10T13:37:24.000Z")
 * @param {string} eventDateString - The string from Gemini (e.g., "January 15" or "Jan 15th")
 * @returns {string} - A fully qualified date string (e.g., "2027-01-15")
 */
export function normalizeEventDate(postTimestamp, eventDateString) {
    const post = new Date(postTimestamp);
    if (!postTimestamp || !Number.isFinite(post.getTime()) || typeof eventDateString !== 'string') return 'Date TBA';
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(post);
    const year = Number(p.slice(0,4));
    const segments = eventDateString.trim().split(/\s+(?:-|–|—|to)\s+/i);
    const normalized = segments.map(segment => {
                if (/^\d{4}-\d{2}-\d{2}$/.test(segment)) {
            const explicitDate = new Date(`${segment}T00:00:00Z`);
            return Number.isFinite(explicitDate.getTime()) && explicitDate.toISOString().slice(0, 10) === segment ? segment : null;
        }
        const cleaned = segment.replace(/\b(\d+)(st|nd|rd|th)\b/gi, '$1').replace(/^([a-z]+)\.\s+/i, '$1 ');
        const numeric = /^(\d{1,2})[-/](\d{1,2})$/.exec(cleaned);
        const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
        const named = /^([a-z]+)\s+(\d{1,2})$/i.exec(cleaned);
        if (!numeric && !named) return null;
        const month = numeric ? Number(numeric[1]) : monthNames.indexOf(named[1].slice(0, 3).toLowerCase()) + 1;
        const day = Number((numeric || named)[2]);
        if (month < 1 || month > 12 || day < 1 || day > 31) return null;
        const date = new Date(Date.UTC(year, month - 1, day));
        if (!Number.isFinite(date.getTime()) || date.getUTCDate() !== day) return null;
        if (date.toISOString().slice(0, 10) < p && Number(p.slice(5, 7)) >= 11 && date.getUTCMonth() <= 2) {
            date.setUTCFullYear(year + 1);
            if (date.getUTCDate() !== day) return null;
        }
        return date.toISOString().slice(0,10);
    });
    return normalized.every(Boolean) && segments.length <= 2 && (segments.length === 1 || normalized[0] <= normalized[1]) ? normalized.join(' - ') : DATE_TBA;
}
// Inserts an event from AI-extracted data, the Instagram post ID, and scraper metadata.
export async function insertEventToDatabase(eventData, postId, { ownerUsername, ownerFullName, coauthorProducers, displayUrl, caption, postUrl, postTimestamp }) {

    console.log(`📥 Processing new event: ${eventData.eventName}...`);

    try {
        // Use the Instagram post ID as the event ID for deduplication
        const newEventId = postId;

        // Owner-first host list, co-authors after (shared shape with eventMerge.js).
        const allHosts = buildHosts(ownerUsername, ownerFullName, coauthorProducers);

        // Resolve curated category ids up front — reads can't go inside the write batch.
        // Invalid AI tags are logged and skipped.
        const { categoryIds, missing } = await resolveCategoryIds(db, eventData.tags);
        for (const tag of missing) {
            console.warn(`⚠️ Ignored invalid tag from Gemini: "${tag}"`);
        }

        // One atomic write batch: the EVENT row, host links, and category links all land
        // together or not at all. (Sequential executes could strand an EVENT row without
        // hosts/tags on a mid-insert failure — and since later runs skip existing event_ids,
        // such a row was never repaired.)
        const stmts = [
            {
                sql: `
                    INSERT INTO EVENT (event_id, event_title, event_description, event_date, event_time, event_location, displayUrl, postUrl, post_timestamp)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                `,
                args: [
                    newEventId,
                    eventData.eventName || UNTITLED_EVENT,
                    caption ?? null,
                    eventData.date || DATE_TBA,
                    eventData.time || TIME_TBA,
                    eventData.location || LOCATION_TBA,
                    displayUrl,
                    postUrl || null,
                    postTimestamp || null
                ]
            },
            ...hostLinkStatements(newEventId, allHosts),
            ...categoryIds.map((cid) => ({
                sql: `INSERT OR IGNORE INTO CATEGORIZED_AS (event_id, category_id) VALUES (?, ?)`,
                args: [newEventId, cid]
            })),
        ];
        await db.batch(stmts, 'write');

        console.log("✅ Pipeline Success: Event securely inserted into Turso!");

        return { success: true, eventId: newEventId };

    } catch (error) {
        console.error("❌ Pipeline Failed. Database error:", error.message);
        throw error; // Callers (pipeline / scripts) decide how to handle a failed insert
    }
}
