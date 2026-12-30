import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSchedule } from './mergeSchedule.js';

test('uses the newer concrete schedule but retains older values for missing fields', () => {
  const existing = { date: '2027-02-05', time: '7PM - 9PM' };
  const incoming = { date: '2027-02-06', time: 'Time TBD' };
  assert.deepEqual(mergeSchedule(existing, incoming, true), { date: '2027-02-06', time: '7PM - 9PM' });
  assert.deepEqual(mergeSchedule(existing, incoming, false), existing);
});
