import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEventDate, expandExplicitDates } from './eventInsert.js';
import { isEventActive } from '../client/eventSchedule.js';

const december = '2026-12-20T18:00:00Z';

test('expands explicit nonconsecutive dates and filters ended occurrences', () => {
    const occurrences = expandExplicitDates({ date: 'Jan 5, 12, 19, 26, 2027', time: '4PM - 7PM' });
    assert.deepEqual(occurrences.map(event => event.date), ['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26']);
    assert.deepEqual(occurrences.filter(event => isEventActive(event, Date.parse('2027-01-14T12:00:00Z'))).map(event => event.date), ['2027-01-19', '2027-01-26']);
    assert.equal(expandExplicitDates({ date: 'February 30, 2027' })[0].date, 'February 30, 2027');
    assert.equal(expandExplicitDates({ date: 'Every Friday' })[0].date, 'Every Friday');
    assert.equal(expandExplicitDates({ date: 'January 5, 2027' })[0].date, '2027-01-05');
});

test('expands yearless lists and filters each occurrence after normalization', () => {
    const normalize = date => expandExplicitDates({ date, time: '4PM - 7PM' })
        .map(event => ({ ...event, date: normalizeEventDate(december, event.date) }));
    const events = normalize('December 20, January 5, 12');
    assert.deepEqual(events.map(event => event.date), ['2026-12-20', '2027-01-05', '2027-01-12']);
    assert.deepEqual(events.filter(event => isEventActive(event, Date.parse('2026-12-27T12:00:00Z'))).map(event => event.date), ['2027-01-05', '2027-01-12']);
    assert.equal(expandExplicitDates({ date: 'February 30, March 1' })[0].date, 'February 30, March 1');
    assert.equal(expandExplicitDates({ date: 'January 5, 2027' })[0].date, '2027-01-05');
    assert.equal(expandExplicitDates({ date: 'January 5, Jan 5' }).length, 1);
});

test('normalizes an upcoming winter event without rolling spring recaps forward', () => {
    assert.equal(normalizeEventDate(december, 'January 15'), '2027-01-15');
    assert.equal(normalizeEventDate(december, 'April 5'), '2026-04-05');
    assert.equal(normalizeEventDate(december, 'December 5'), '2026-12-05');
    assert.equal(normalizeEventDate(december, '2026-01-15'), '2026-01-15');
});

test('resolves date ranges and invalid dates conservatively', () => {
    assert.equal(normalizeEventDate(december, 'December 31 - January 2'), '2026-12-31 - 2027-01-02');
    assert.equal(normalizeEventDate(december, '2027-02-30'), 'Date TBA');
    assert.equal(normalizeEventDate(december, 'January 15 - December 1'), 'Date TBA');
    assert.equal(normalizeEventDate('garbled', 'January 15'), 'Date TBA');
});

test('normalized past events are excluded and year-crossing future events are retained', () => {
    const now = Date.parse('2026-12-27T04:00:00Z');
    assert.equal(isEventActive({ date: normalizeEventDate(december, 'January 15'), time: '3PM - 5PM' }, now), true);
    assert.equal(isEventActive({ date: normalizeEventDate(december, 'April 5'), time: '3PM - 5PM' }, now), false);
});

test('normalizes abbreviated month names with periods', () => {
    assert.equal(normalizeEventDate(december, 'Jan. 15'), '2027-01-15');
    assert.equal(normalizeEventDate(december, 'Dec. 31 - Jan. 2'), '2026-12-31 - 2027-01-02');
});

test('normalizes numeric month-day without accepting invalid dates', () => {
    assert.equal(normalizeEventDate(december, '01-15'), '2027-01-15');
    assert.equal(normalizeEventDate(december, '12/07'), '2026-12-07');
    assert.equal(normalizeEventDate(december, '13-01'), 'Date TBA');
    assert.equal(normalizeEventDate(december, '02-30'), 'Date TBA');
});
