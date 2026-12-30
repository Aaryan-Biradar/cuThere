import test from 'node:test';
import assert from 'node:assert/strict';
import { isPlaceholder } from './placeholders.js';

test('recognizes unknown schedules and locations without hiding real values', () => {
  for (const value of ['TBD', 'Location TBD', 'Time  To Be Determined', 'Date To Be Announced', 'unknown', 'not specified', 'TBA']) {
    assert.equal(isPlaceholder(value), true, value);
  }
  for (const value of ['Toronto', '7PM - 9PM', '2027-01-15', 'TBD Festival']) {
    assert.equal(isPlaceholder(value), false, value);
  }
});
