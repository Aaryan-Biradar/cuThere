// The event schedule describes Ottawa wall-clock times, regardless of viewer location.
const toronto = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

const vancouver = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Vancouver', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function wallClock(instant, formatter = toronto) {
  const parts = Object.fromEntries(formatter.formatToParts(instant).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
}

export function torontoDate(instant = Date.now()) {
  const parts = Object.fromEntries(toronto.formatToParts(instant).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function torontoTime(instant = Date.now()) {
  const parts = Object.fromEntries(toronto.formatToParts(instant).map(({ type, value }) => [type, value]));
  return `${parts.hour}:${parts.minute}`;
}

function localInstant(date, minutes, formatter = toronto) {
  const target = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
  // Observe offsets before and after a possible DST transition; verify the round trip.
  const offsets = new Set([-24, 0, 24].map(hours => {
    const sample = target + hours * 3_600_000;
    return wallClock(sample, formatter) - sample;
  }));
  const matches = [...offsets].map(offset => target - offset)
    .filter(candidate => wallClock(candidate, formatter) === target);
  if (!matches.length) return null; // A skipped wall-clock time during spring-forward.
  // A repeated fall-back time has two possible instants. Use the earlier one
  // so an event whose actual end was the first occurrence is not shown later.
  return Math.min(...matches);
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01' || value === '1970-01-01') return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return value;
}

function timeCandidates(value, inheritedPeriod) {
  const match = value.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?$/i)
    || value.trim().match(/^(\d{1,2})(?::(\d{2}))?$/);
  if (!match) return [];
  const [, hourText, minuteText = '0', period] = match;
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (minute > 59 || hour > 23) return [];
  if (period) return hour >= 1 && hour <= 12 ? [(hour % 12 + (period.toLowerCase() === 'p' ? 12 : 0)) * 60 + minute] : [];
  if (inheritedPeriod && hour >= 1 && hour <= 12) return [hour % 12 * 60 + minute, (hour % 12 + 12) * 60 + minute];
  return match[2] !== undefined || hour > 12 || hour === 0 ? [hour * 60 + minute] : [];
}

export function eventDateRange(value) {
  const dates = String(value ?? '').trim().match(/^(\d{4}-\d{2}-\d{2})(?:\s*(?:-|–|—|\bto\b)\s*(\d{4}-\d{2}-\d{2}))?$/i);
  if (!dates) return null;
  const first = validDate(dates[1]);
  const last = validDate(dates[2] ?? dates[1]);
  if (!first || !last || first > last) return null;
  return { first, last };
}

export function eventSchedule(event) {
  const range = eventDateRange(event.date ?? event.event_date);
  if (!range) return null;
  const { first, last } = range;

  const rawTime = String(event.time ?? event.event_time ?? '').trim();
  const zone = rawTime.match(/\s+\(?(ET|EST|EDT|PT|PST|PDT)\)?$/i)?.[1]?.toUpperCase();
  const time = zone ? rawTime.replace(/\s+\(?(?:ET|EST|EDT|PT|PST|PDT)\)?$/i, '') : rawTime;
  const fixedOffsets = { EST: 300, EDT: 240, PST: 480, PDT: 420 };
  const instant = zone in fixedOffsets
    ? (date, minutes) => Date.parse(`${date}T00:00:00Z`) + (minutes + fixedOffsets[zone]) * 60_000
    : zone === 'PT' ? (date, minutes) => localInstant(date, minutes, vancouver) : localInstant;
  if (/^all[ -]?day$/i.test(time)) {
    return { startAt: instant(first, 0), endAt: instant(last, 1440) };
  }
  const times = time.split(/\s*(?:-|–|—|\bto\b)\s*/i);
  const hasPeriod = value => /[ap]\.?m\.?$/i.test(value);
  const starts = timeCandidates(times[0], times.length === 2 && hasPeriod(times[1]));
  const ends = times.length === 2 ? timeCandidates(times[1], hasPeriod(times[0])) : [];
  let start = starts[0] ?? 0;
  let end = start;
  if (ends.length && starts.length) {
    let duration = Infinity;
    for (const candidateStart of starts) {
      for (const candidateEnd of ends) {
        const candidateDuration = (candidateEnd - candidateStart + 1440) % 1440;
        if (candidateDuration > 0 && candidateDuration < duration) {
          start = candidateStart;
          end = candidateEnd;
          duration = candidateDuration;
        }
      }
    }
  }
  // Without an announced end, conservatively expire at the announced start or local midnight.
  const startAt = instant(first, start);
  const endAt = instant(last, end + (first === last && end < start ? 1440 : 0));
  return startAt === null || endAt === null ? null : { startAt, endAt };
}

export function isEventActive(event, now = Date.now()) {
  const schedule = eventSchedule(event);
  return schedule !== null && schedule.endAt > Number(now);
}

// Calendar components accept local date and time strings plus an explicit time zone.
export function eventCalendarDetails(event) {
  const range = eventDateRange(event.date ?? event.event_date);
  const schedule = eventSchedule(event);
  if (!range || !schedule) return null;
  const time = String(event.time ?? event.event_time ?? '').trim().replace(/\s+\(?(?:ET|EST|EDT|PT|PST|PDT)\)?$/i, '');
  const times = time.split(/\s*(?:-|–|—|\bto\b)\s*/i);
  const startKnown = timeCandidates(times[0], times.length === 2 && /[ap]\.?m\.?$/i.test(times[1])).length > 0;
  const endKnown = times.length === 2 && timeCandidates(times[1], /[ap]\.?m\.?$/i.test(times[0])).length > 0;
  if (!startKnown) return { startDate: range.first, endDate: range.last, startTime: null, endTime: null };
  return {
    startDate: torontoDate(schedule.startAt),
    endDate: torontoDate(schedule.endAt),
    startTime: torontoTime(schedule.startAt),
    endTime: endKnown ? torontoTime(schedule.endAt) : null,
  };
}
