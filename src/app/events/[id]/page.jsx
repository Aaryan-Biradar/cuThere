'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { BackLink, SiteFooter, SiteHeader } from '@/components/SiteChrome';
import { ChevronLeftIcon, LocationPinIcon } from '@/components/icons';
import {
  estimateEndTime,
  formatEventDateTime,
  nextIsoDate,
} from '@/lib/client/eventDateUtils';
import { eventCalendarDetails, isEventActive } from '@/lib/client/eventSchedule';
import { getCachedEvent, setCachedEvent } from '@/lib/client/eventsCache';
import { DEFAULT_EVENT_IMAGE, SITE_TITLE, UNTITLED_EVENT } from '@/lib/client/copy';

const CalendarButton = dynamic(() => import('@/components/CalendarButton'), {
  ssr: false,
  loading: () => (
    <button
      type="button"
      disabled
      className="flex w-full shrink-0 cursor-wait items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white py-2.5 text-sm font-bold text-[#111827] shadow-sm sm:py-3 box-border"
    >
      Add to Calendar
    </button>
  ),
});

export default function EventDetailPage() {
  const params = useParams();
  const idValue = params?.id;
  const id = Array.isArray(idValue) ? idValue[0] : idValue;
  const [event, setEvent] = useState(() => (id ? getCachedEvent(id) : null));
  const [loading, setLoading] = useState(() => !(id && getCachedEvent(id)));

  useEffect(() => {
    if (!event || event.error) return undefined;
    const refresh = () => {
      if (!isEventActive(event)) {
        setEvent(null);
        setCachedEvent(id, null);
      }
    };
    const timer = window.setInterval(refresh, 1000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [event, id]);

  useEffect(() => {
    if (!id) return undefined;

    let cancelled = false;
    const cached = getCachedEvent(id);
    if (cached) {
      // Warm cache → render instantly, then refresh in the background.
      setEvent(cached);
      setLoading(false);
    } else {
      setLoading(true);
      setEvent(null);
    }

    async function fetchEvent() {
      try {
        const res = await fetch(`/api/events/${id}`, { cache: 'no-store' });
        const data = await res.json();
        if (cancelled) return;
        if (res.status === 404) {
          setEvent(null);
          setCachedEvent(id, null);
        } else if (!res.ok || data?.error) {
          if (!cached) setEvent({ error: 'Unable to load event.' });
        } else if (!isEventActive(data)) {
          setEvent(null);
          setCachedEvent(id, null);
        } else {
          setEvent(data);
          // Cache everything EXCEPT the live rsvp_count (we always refetch that fresh).
          const cacheable = { ...data };
          delete cacheable.rsvp_count;
          setCachedEvent(id, cacheable);
        }
      } catch (error) {
        if (cancelled) return;
        if (!cached) setEvent({ error: 'Unable to load event.' });
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchEvent();

    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    if (!event || event.error) {
      document.title = SITE_TITLE;
      return undefined;
    }
    const label = event.title?.trim() || UNTITLED_EVENT;
    document.title = `${label} — cuThere`;
    return () => {
      document.title = SITE_TITLE;
    };
  }, [event]);

  const shell = (children, { hideFooterOnMobile } = {}) => (
    <div className="flex min-h-screen flex-col bg-brand-cream text-[#111827] [font-family:var(--font-brand-sans)]">
      <SiteHeader />
      <div className="flex min-h-0 flex-1 flex-col pt-[calc(env(safe-area-inset-top)+3.5rem)] sm:pt-[calc(env(safe-area-inset-top)+4rem)]">
        {children}
      </div>
      <SiteFooter className={hideFooterOnMobile ? 'hidden lg:block' : ''} />
    </div>
  );

  if (loading) {
    return shell(
      <main className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col lg:h-[calc(100vh-4rem)] lg:min-h-[calc(100vh-4rem)] lg:flex-row lg:overflow-hidden">
        <div className="flex min-h-0 w-full flex-1 flex-col gap-4 px-4 pb-8 pt-5 sm:pt-6 lg:w-[60%] lg:justify-center lg:px-10 lg:py-16 lg:pr-12">
          <div className="h-7 w-40 animate-pulse rounded-lg bg-[#E5E7EB] lg:hidden" />
          <div className="h-[min(40vh,18rem)] w-full animate-pulse rounded-2xl bg-[#E5E7EB] lg:hidden" />
          <div className="h-10 w-full animate-pulse rounded-lg bg-[#E5E7EB] sm:h-12" />
          <div className="h-6 w-56 animate-pulse rounded bg-[#E5E7EB]" />
          <div className="h-28 w-full animate-pulse rounded-lg bg-[#E5E7EB]" />
          <div className="mt-2 flex flex-col gap-3 lg:hidden">
            <div className="h-12 w-full animate-pulse rounded-xl bg-[#E5E7EB]" />
            <div className="h-12 w-full animate-pulse rounded-xl bg-[#E5E7EB]" />
          </div>
        </div>
        <div className="hidden min-h-[calc(100dvh-8rem)] w-full flex-1 items-center justify-center bg-[#F3F4F6] p-10 lg:flex lg:w-[40%]">
          <div className="aspect-square w-full max-w-md animate-pulse rounded-2xl bg-[#E5E7EB]" />
        </div>
      </main>,
      { hideFooterOnMobile: true }
    );
  }

  if (!event || event.error) {
    return shell(
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-5 py-16 sm:px-8">
        <a
          href="/"
          className="inline-flex w-fit items-center gap-2 rounded-full border border-gray-200 px-4 py-2 text-sm font-semibold text-[#111827] transition hover:border-gray-300"
        >
          <ChevronLeftIcon />
          Back
        </a>
        <p className="mt-8 text-base font-medium text-slate-600">{event?.error || 'Event not found.'}</p>
      </main>,
      { hideFooterOnMobile: true }
    );
  }

  const imageSrc = event.displayUrl || DEFAULT_EVENT_IMAGE;

  const calendar = eventCalendarDetails(event);
  const estimatedEnd = calendar?.startTime && !calendar.endTime
    ? estimateEndTime(calendar.startTime)
    : null;
  const calendarEndDate = estimatedEnd?.wrapsPastMidnight
    ? nextIsoDate(calendar.endDate)
    : calendar?.endDate;

  const eventButtons = (
    <div className="flex w-full min-w-0 flex-row flex-nowrap gap-2 sm:gap-3">
      <div className="flex min-w-0 flex-1 [&>add-to-calendar-button]:w-full [&>div]:w-full">
        <CalendarButton
          name={event.title || UNTITLED_EVENT}
          options={['Apple', 'Google', 'Outlook.com']}
          location={event.location || ''}
          {...(calendar ? { startDate: calendar.startDate, endDate: calendarEndDate } : {})}
          {...(calendar?.startTime ? { startTime: calendar.startTime } : {})}
          {...(calendar?.endTime || estimatedEnd ? { endTime: calendar?.endTime || estimatedEnd.time } : {})}
          timeZone={process.env.NEXT_PUBLIC_TIMEZONE || 'America/Toronto'}
          description={event.description || ''}
          lightMode="light"
        />
      </div>
      <a
        href={event.postUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="flex min-w-0 flex-1 shrink items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-1 py-2.5 text-xs font-bold text-[#111827] transition hover:bg-gray-50 sm:gap-2 sm:px-2 sm:py-3 sm:text-sm box-border"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
          <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" />
        </svg>
        Instagram Post
      </a>
    </div>
  );

  return shell(
    <main className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col lg:h-[calc(100vh-4rem)] lg:min-h-[calc(100vh-4rem)] lg:flex-row lg:overflow-hidden">
      {/* Mobile / tablet: full-width single column */}
      <article className="flex min-h-0 w-full min-w-0 flex-col px-4 pb-10 pt-8 sm:px-6 sm:pt-6 lg:order-1 lg:w-[60%] lg:overflow-y-auto lg:px-10 lg:py-16 lg:pr-12">
        <BackLink className="mb-4 inline-flex lg:hidden" />

        {/* Full-width image band on small screens */}
        <div className="relative -mx-4 mb-4 overflow-hidden bg-[#F8F9FA] sm:-mx-6 sm:rounded-2xl lg:hidden">
          <img
            src={imageSrc}
            alt={event.title || 'Event'}
            className="mx-auto block h-auto max-h-[min(42vh,20rem)] w-full object-contain object-center px-2 py-3 sm:max-h-[min(48vh,24rem)] sm:px-4"
          />
        </div>

        {/* Mobile / tablet: calendar + Instagram in one row, directly under the image */}
        <div className="mb-8 w-full min-w-0 lg:hidden">{eventButtons}</div>

        <BackLink className="mb-8 hidden lg:inline-flex" />

        <div className="space-y-3 sm:space-y-4 lg:space-y-4">
          <h1 className="font-sans text-3xl font-black leading-tight tracking-tight text-[#111827] sm:text-4xl lg:text-5xl">
            {event.title || UNTITLED_EVENT}
          </h1>

          <div className="flex flex-col gap-1">
            <p className="font-sans text-lg font-bold text-university-red sm:text-xl">
              {formatEventDateTime(event.date || event.event_date, event.time)}
            </p>
            {event.location && (
              <p className="inline-flex items-center gap-1.5 font-sans text-sm font-semibold text-slate-500 sm:text-base">
                <LocationPinIcon className="h-4 w-4 shrink-0" strokeWidth={2} dotRadius={2} />
                {event.location}
              </p>
            )}
          </div>

          {event.hosts && event.hosts.length > 0 && (
            <div className="mt-2 inline-block max-w-full rounded-xl bg-[#FFF7ED] px-4 py-2 text-[#92400E] sm:mt-4">
              <span className="text-[10px] font-bold uppercase tracking-widest text-[#B45309]">Hosted by: </span>
              <span className="ml-1 font-bold">{event.hosts.join(', ')}</span>
            </div>
          )}
        </div>

        {event.description && (
          <div className="mt-8 border-t border-gray-100 pt-8">
            <p className="w-full text-base leading-relaxed text-slate-700 sm:text-[17px]">
              {event.description}
            </p>
          </div>
        )}
      </article>

      {/* Desktop: Image + Buttons */}
      <div className="hidden w-full flex-col items-center justify-center bg-[#F8F9FA] p-6 sm:p-10 lg:order-2 lg:flex lg:w-[40%] lg:p-12">
        <div className="flex w-full max-w-lg flex-col items-center gap-6">
          <div className="w-full overflow-hidden rounded-2xl shadow-xl ring-1 ring-black/5">
            <img
              src={imageSrc}
              alt={event.title || 'Event'}
              className="mx-auto h-auto max-h-[50vh] w-full object-contain"
            />
          </div>
          <div className="flex w-full min-w-0 flex-col gap-3">{eventButtons}</div>
        </div>
      </div>
    </main>,
    { hideFooterOnMobile: true }
  );
}
