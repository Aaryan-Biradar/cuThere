'use client';

import { useEffect, useMemo, useState } from 'react';
import { eventSchedule, isEventActive, torontoDate } from '@/lib/client/eventSchedule';
import { getCachedEvents, setCachedEvents } from '@/lib/client/eventsCache';

const DEFAULT_TAG_PILLS = ['All'];
// Tags pinned to the front of the list (right after the "This Week" section);
// every other tag is ordered by how many upcoming events it has (most first).
const PINNED_TAGS = process.env.NEXT_PUBLIC_PINNED_TAGS
  ? process.env.NEXT_PUBLIC_PINNED_TAGS.split(',').map((t) => t.trim()).filter(Boolean)
  : ['Free Food'];

export function slugifySection(title) {
  return `section-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

function uniqueByEventId(items) {
  const seen = new Set();
  return items.filter((event, index) => {
    const key =
      event?.id != null && event?.id !== ''
        ? `id:${String(event.id)}`
        : `fallback:${event?.title || ''}-${event?.date || ''}-${index}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Loads + normalizes the events list (with an in-memory cache), and derives the
 * home page's sections and filter-pill labels from it.
 *
 * Behavior preserved from the original inline implementation:
 *  - warm cache renders instantly (no loading flash); cold cache shows loading
 *  - a failed refetch keeps cached data instead of clearing it
 *  - `sections` is ordered: "This Week" first, then pinned tags, then tags by
 *    descending upcoming-event count (name as tiebreaker)
 *  - empty sections are dropped so no "0 events" placeholders render, and the
 *    pill labels stay in sync with the sections that actually show.
 *
 * @returns {{ events: any[], loading: boolean, sections: Array<{title: string, sectionId: string, events: any[]}>, pillLabels: string[] }}
 */
export function useEvents() {
  const [loadedEvents, setEvents] = useState(() => getCachedEvents() ?? []);
  const [now, setNow] = useState(Date.now);
  const events = useMemo(() => loadedEvents.filter(event => isEventActive(event, now)), [loadedEvents, now]);

  useEffect(() => {
    const refreshClock = () => setNow(Date.now());
    const timer = window.setInterval(refreshClock, 1000);
    window.addEventListener('focus', refreshClock);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshClock);
    };
  }, []);
  // Only show the loading state on a cold cache; a warm cache renders instantly.
  const [loading, setLoading] = useState(() => getCachedEvents() === null);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let pending = false;
    async function fetchEvents() {
      if (pending || cancelled) return;
      pending = true;
      try {
        const res = await fetch('/api/events', { cache: 'no-store' });
        if (!res.ok) throw new Error(`Events request failed: ${res.status}`);
        const data = await res.json();
        if (!Array.isArray(data)) throw new Error('Invalid events response');
        if (cancelled) return;
        setEvents(data);
        setCachedEvents(data);
        setLoadError(false);
      } catch {
        if (cancelled) return;
        // Keep any active cached data on transient request failures.
        setLoadError(getCachedEvents() === null);
      } finally {
        pending = false;
        if (!cancelled) setLoading(false);
      }
    }

    fetchEvents();
    window.addEventListener('focus', fetchEvents);
    const timer = window.setInterval(fetchEvents, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', fetchEvents);
    };
  }, [retry]);

  function retryEvents() {
    setLoadError(false);
    setLoading(true);
    setRetry(previous => previous + 1);
  }

  const activeTags = useMemo(() => {
    const tags = new Set();
    events.forEach((event) => {
      (event.tags || []).forEach((tag) => tags.add(tag));
      if (event.category) tags.add(event.category);
    });
    return Array.from(tags);
  }, [events]);

  // Hide sections (categories or "This Week") that have no upcoming events,
  // so empty "0 events" placeholders don't clutter the home page.
  const sections = useMemo(() => {
    const weekEnd = new Date(`${torontoDate(now)}T00:00:00Z`);
    weekEnd.setUTCDate(weekEnd.getUTCDate() + (Number(process.env.NEXT_PUBLIC_THIS_WEEK_DAYS) || 7));
    const weekEndDate = weekEnd.toISOString().slice(0, 10);

    const futureEvents = uniqueByEventId([...events]).sort((a, b) => {
      const aDate = eventSchedule(a)?.startAt || Number.POSITIVE_INFINITY;
      const bDate = eventSchedule(b)?.startAt || Number.POSITIVE_INFINITY;
      return aDate - bDate;
    });

    const weekEvents = futureEvents.filter(event => torontoDate(eventSchedule(event).startAt) <= weekEndDate);

    // Build a section per tag, then order them: pinned tags (e.g. Free Food)
    // first, then whichever tag has the most upcoming events, name as tiebreaker.
    const rank = (tag) => {
      const index = PINNED_TAGS.indexOf(tag);
      return index === -1 ? PINNED_TAGS.length : index;
    };

    const tagSections = activeTags
      .map((tag) => ({
        title: tag,
        sectionId: slugifySection(tag),
        events: futureEvents.filter(
          (event) => event.category === tag || (event.tags || []).includes(tag)
        ),
      }))
      .sort(
        (a, b) =>
          rank(a.title) - rank(b.title) ||
          b.events.length - a.events.length ||
          a.title.localeCompare(b.title)
      );

    return [
      { title: 'This Week', sectionId: slugifySection('This Week'), events: weekEvents },
      ...tagSections,
    ].filter((section) => section.events.length > 0);
  }, [events, activeTags, now]);

  // Keep the filter pills in sync with the sections that are actually shown,
  // so a pill never scrolls to a section that isn't there.
  const pillLabels = useMemo(() => {
    const ordered = [];
    const seen = new Set();
    [...DEFAULT_TAG_PILLS, ...sections.map((section) => section.title)].forEach((tag) => {
      if (!seen.has(tag)) {
        ordered.push(tag);
        seen.add(tag);
      }
    });
    return ordered;
  }, [sections]);

  return { events, loading, loadError, retryEvents, sections, pillLabels, now };
}
