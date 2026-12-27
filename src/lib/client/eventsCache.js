/**
 * Tiny in-memory client cache for fetched events.
 *
 * Module state persists across client-side navigations (the SPA session), so revisiting the
 * home page or an event page renders instantly during a fresh request. It resets on a full page
 * reload, where fresh data is fetched from the API.
 *
 * Intentionally dependency-free; swap in SWR later if you want built-in dedup/revalidation.
 */

import { isEventActive } from './eventSchedule.js';

let allEvents = null;         // normalized events array, or null if never fetched this session
const eventsById = new Map(); // id -> event detail object

// Browser-only: never hold state during SSR, so a long-lived server process can't leak
// one request's data into another request's render.
const isServer = typeof window === 'undefined';

export function getCachedEvents() {
    return isServer || allEvents === null ? null : allEvents.filter(event => isEventActive(event));
}

export function setCachedEvents(events) {
    if (!isServer) {
        allEvents = events.filter(event => isEventActive(event));
        const activeIds = new Set(allEvents.map(event => String(event.id)));
        for (const id of eventsById.keys()) {
            if (!activeIds.has(String(id))) eventsById.delete(id);
        }
    }
}

export function getCachedEvent(id) {
    if (isServer) return null;
    const event = eventsById.get(id);
    if (event && isEventActive(event)) return event;
    eventsById.delete(id);
    return null;
}

export function setCachedEvent(id, event) {
    if (!isServer) {
        if (event && isEventActive(event)) eventsById.set(id, event);
        else eventsById.delete(id);
    }
}
