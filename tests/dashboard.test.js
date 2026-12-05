import test from 'node:test';
import assert from 'node:assert/strict';
import { monthBuckets } from '../services/dashboard.js';
test('month ranges use Indian calendar boundaries including UTC year transitions', () => {
  const rows = monthBuckets('6m', new Date('2026-12-31T19:00:00Z'));
  assert.equal(rows.length, 6); assert.equal(rows.at(-1).key, '2027-01');
  assert.equal(rows.at(-1).start.toISOString(), '2026-12-31T18:30:00.000Z');
  assert.equal(monthBuckets('year', new Date('2026-12-31T19:00:00Z')).length, 1);
});
