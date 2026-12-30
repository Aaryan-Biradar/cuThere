import test from 'node:test';
import assert from 'node:assert/strict';
import { isEventActive, eventSchedule, torontoDate, eventCalendarDetails } from './eventSchedule.js';
import { formatEventDateTime, parseEventDate } from './eventDateUtils.js';
const event = (date,time) => ({date,time});
test('recognizes Eastern zone suffixes and honors their offsets', () => {
 assert.equal(eventSchedule(event('2027-01-10', '8:00PM - 9:00PM EST')).endAt, Date.parse('2027-01-11T02:00:00Z'));
 assert.equal(eventSchedule(event('2027-07-10', '8:00PM - 9:00PM EDT')).endAt, Date.parse('2027-07-11T01:00:00Z'));
 assert.equal(eventSchedule(event('2027-07-10', '8:00PM - 9:00PM ET')).endAt, Date.parse('2027-07-11T01:00:00Z'));
 assert.equal(isEventActive(event('2027-01-10', '8:00PM - 9:00PM EST'), Date.parse('2027-01-11T01:30:00Z')), true);
 assert.equal(eventCalendarDetails(event('2027-01-10', '8:00PM - 9:00PM EST')).endTime, '21:00');
});
test('Toronto end time is exclusive during winter',()=>{
 const e=event('2027-01-10','1PM - 2PM');
 assert.equal(isEventActive(e,Date.parse('2027-01-10T18:59:59Z')),true);
 assert.equal(isEventActive(e,Date.parse('2027-01-10T19:00:00Z')),false);
});
test('summer time and overnight end',()=>{
 const e=event('2027-07-10','11PM - 2AM');
 assert.equal(eventSchedule(e).endAt,Date.parse('2027-07-11T06:00:00Z'));
});
test('unknown date and time handled conservatively',()=>{
 assert.equal(isEventActive(event('Date TBA','2PM')),false);
 assert.equal(isEventActive(event('2027-01-10','Time TBA'),Date.parse('2027-01-09T23:00:00Z')),true);
 assert.equal(isEventActive(event('2027-01-10','Time TBA'),Date.parse('2027-01-10T05:00:00Z')),false);
 assert.equal(eventSchedule(event('2027-02-30','2PM')),null);
});
test('range ends on last date',()=>{
 assert.equal(eventSchedule(event('2027-01-10 - 2027-01-12','1PM - 2PM')).endAt,Date.parse('2027-01-12T19:00:00Z'));
});

test('ranges inherit meridiem',()=>{
 assert.equal(eventSchedule(event('2027-01-10','2PM - 4')).endAt,Date.parse('2027-01-10T21:00:00Z'));
 assert.equal(eventSchedule(event('2027-01-10','2 - 4PM')).endAt,Date.parse('2027-01-10T21:00:00Z'));
});
test('ambiguous overnight range selects shorter duration',()=>{
 assert.equal(eventSchedule(event('2027-01-10','11 - 2AM')).startAt,Date.parse('2027-01-11T04:00:00Z'));
 assert.equal(eventSchedule(event('2027-01-10','11 - 2AM')).endAt,Date.parse('2027-01-11T07:00:00Z'));
});

test('spring-forward skips nonexistent local hours and shifts daylight offsets', () => {
  assert.equal(eventSchedule(event('2027-03-14', '2:30AM - 3:30AM')), null);
  assert.deepEqual(eventSchedule(event('2027-03-14', '1:30AM - 3:30AM')), {
    startAt: Date.parse('2027-03-14T06:30:00Z'),
    endAt: Date.parse('2027-03-14T07:30:00Z'),
  });
});

test('fall-back resolves repeated start and end hours', () => {
  assert.deepEqual(eventSchedule(event('2027-11-07', '1:15AM - 1:45AM')), {
    startAt: Date.parse('2027-11-07T05:15:00Z'),
    endAt: Date.parse('2027-11-07T05:45:00Z'),
  });
  assert.equal(isEventActive(event('2027-11-07', '1:15AM - 1:45AM'), Date.parse('2027-11-07T06:15:00Z')), false);
});

test('all-day events end at midnight following their last date', () => {
  assert.equal(eventSchedule(event('2027-03-14', 'All-day')).endAt, Date.parse('2027-03-15T04:00:00Z'));
  assert.equal(eventSchedule(event('2027-11-06 - 2027-11-07', 'All day')).endAt, Date.parse('2027-11-08T05:00:00Z'));
});

test('24-hour time, dotted meridiem, and database row field names are supported', () => {
  assert.equal(eventSchedule({ event_date: '2027-01-10', event_time: '18:30 - 21:00' }).endAt, Date.parse('2027-01-11T02:00:00Z'));
  assert.equal(eventSchedule(event('2027-01-10', '2 p.m. – 4 p.m.')).endAt, Date.parse('2027-01-10T21:00:00Z'));
  assert.equal(eventSchedule(event('2027-01-10', '14')).startAt, Date.parse('2027-01-10T19:00:00Z'));
  assert.equal(eventSchedule(event('2027-01-10–2027-01-12', '14:00 - 16:00')).endAt, Date.parse('2027-01-12T21:00:00Z'));
});

test('invalid dates and reverse ranges never show', () => {
  for (const date of ['2027-02-29', '2027-13-01', '1970-01-01', '2027-02-01 - 2027-01-31', 'January 10']) {
    assert.equal(eventSchedule(event(date, '2PM')), null);
  }
});

test('Toronto date differs correctly from UTC and range dates display', () => {
  assert.equal(torontoDate(Date.parse('2027-01-10T04:59:00Z')), '2027-01-09');
  assert.equal(formatEventDateTime('2027-01-10 - 2027-01-12', '2PM'), 'January 10, 2027 – January 12, 2027 · 2PM');
  assert.equal(parseEventDate('2027-02-29'), null);
});

test('calendar uses real end time and overnight date, or omits unknown time', () => {
  assert.deepEqual(eventCalendarDetails(event('2027-01-10', '11PM - 2AM')), {
    startDate: '2027-01-10', endDate: '2027-01-11', startTime: '23:00', endTime: '02:00',
  });
  assert.deepEqual(eventCalendarDetails(event('2027-01-10 - 2027-01-12', 'all day')), {
    startDate: '2027-01-10', endDate: '2027-01-12', startTime: null, endTime: null,
  });
  assert.deepEqual(eventCalendarDetails(event('2027-01-10', '2PM')), {
    startDate: '2027-01-10', endDate: '2027-01-10', startTime: '14:00', endTime: null,
  });
});

test('Pacific suffixes preserve the announced instant and calendar conversion', () => {
  assert.equal(eventSchedule(event('2026-12-31', '7:20PM - 9:40PM PST')).endAt, Date.parse('2027-01-01T05:40:00Z'));
  assert.equal(eventSchedule(event('2026-07-01', '10:00AM - 11:00AM PDT')).endAt, Date.parse('2026-07-01T18:00:00Z'));
  assert.equal(eventSchedule(event('2026-07-01', '10:00AM - 11:00AM PST')).endAt, Date.parse('2026-07-01T19:00:00Z'));
  assert.equal(eventSchedule(event('2026-07-01', '10:00AM - 11:00AM PT')).endAt, Date.parse('2026-07-01T18:00:00Z'));
  assert.equal(eventSchedule(event('2026-03-08', '2:30AM PT')), null);
  assert.equal(eventSchedule(event('2026-11-01', '1:30AM PT')).endAt, Date.parse('2026-11-01T08:30:00Z'));
  assert.equal(eventCalendarDetails(event('2026-12-31', '7:20PM - 9:40PM PST')).startTime, '22:20');
});
