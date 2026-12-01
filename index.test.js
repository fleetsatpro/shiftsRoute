import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCsv, buildRotationWorkEntries, isValidCalendarDate, isValidMonth, summarizePriorFinalStateRows } from './helpers.js';

test('calendar validation rejects impossible and malformed dates/months', () => {
  assert.equal(isValidCalendarDate('2026-11-27'), true);
  assert.equal(isValidCalendarDate('2026-02-29'), false);
  assert.equal(isValidCalendarDate('2026-2-09'), false);
  assert.equal(isValidCalendarDate('not-a-date'), false);
  assert.equal(isValidMonth('2026-11'), true);
  assert.equal(isValidMonth('2026-13'), false);
  assert.equal(isValidMonth('2026-1'), false);
});

test('CSV export quotes fields and neutralizes spreadsheet formulas', () => {
  const csv = buildCsv([
    { staff_id: 's1', staff_name: '=HYPERLINK("https://evil.test","click")', department_id: '+CMD', date: '2026-11-01', shift_code: 'D' },
    { staff_id: 's2', staff_name: 'Normal, Name', department_id: 'SCE', date: '2026-11-01', shift_code: 'N' },
    { staff_id: 's3', staff_name: 'Cross Desk', roster_department_id: 'ISOC', home_department_id: 'SCE', date: '2026-11-02', shift_code: 'FSA', coverage_department_id: 'ISOC', coverage_shift_code: 'D' },
  ], '2026-11');
  assert.ok(csv.includes('"\'=HYPERLINK(""https://evil.test"",""click"")"'));
  assert.ok(csv.includes('"\'+CMD"'));
  assert.ok(csv.includes('"Normal, Name"'));
  assert.ok(csv.includes('"ISOC","Cross Desk","SCE"'));
  assert.ok(csv.includes('"FSA:ISOC/D"'));
  assert.ok(csv.startsWith('"Department","Staff","Home Team","2026-11-01"'));
});


test('prior final state retains the most recent work shift when the month ends with off-days', () => {
  const state = summarizePriorFinalStateRows([
    { date: '2026-11-30', code: 'O' },
    { date: '2026-11-29', code: 'O' },
    { date: '2026-11-28', code: 'O' },
    { date: '2026-11-27', code: 'N' },
    { date: '2026-11-26', code: 'N' },
  ]);
  assert.deepEqual(state, { lastShift: 'night', consecutiveWork: 0, consecutiveRestDays: 3 });
});

test('prior final state carries an earned four-day recovery block across the month boundary', () => {
  const state = summarizePriorFinalStateRows([
    { date: '2026-11-30', code: 'O' },
    { date: '2026-11-29', code: 'O' },
    { date: '2026-11-28', code: 'O' },
    { date: '2026-11-27', code: 'O' },
    { date: '2026-11-26', code: 'N' },
  ]);
  assert.deepEqual(state, { lastShift: 'night', consecutiveWork: 0, consecutiveRestDays: 4 });
});

test('prior final state counts a live work streak without resetting at month end', () => {
  const state = summarizePriorFinalStateRows([
    { date: '2026-11-30', code: 'DC' },
    { date: '2026-11-29', code: 'DC' },
    { date: '2026-11-28', code: 'DC' },
    { date: '2026-11-27', code: 'O' },
  ]);
  assert.deepEqual(state, { lastShift: 'day', consecutiveWork: 3, consecutiveRestDays: 0 });
});


test('rotation timeline includes work blocks around an off-cycle relief date before home schedules exist', () => {
  const entries = buildRotationWorkEntries([{
    anchor_date: '2026-12-01',
    effective_from: '2026-12-01',
    effective_to: null,
    cycle_codes_json: JSON.stringify([
      'D','D','D','D','D',
      'O','O','O','O','O',
      'N','N','N','N','N',
      'O','O','O','O','O',
    ]),
  }], '2026-12-10', 8, 8);

  assert.deepEqual(
    entries.filter(row => row.date >= '2026-12-02' && row.date <= '2026-12-05'),
    [
      { date: '2026-12-02', code: 'D' },
      { date: '2026-12-03', code: 'D' },
      { date: '2026-12-04', code: 'D' },
      { date: '2026-12-05', code: 'D' },
    ],
  );
  assert.deepEqual(
    entries.filter(row => row.date >= '2026-12-11' && row.date <= '2026-12-15'),
    [
      { date: '2026-12-11', code: 'N' },
      { date: '2026-12-12', code: 'N' },
      { date: '2026-12-13', code: 'N' },
      { date: '2026-12-14', code: 'N' },
      { date: '2026-12-15', code: 'N' },
    ],
  );
  assert.ok(!entries.some(row => row.date >= '2026-12-06' && row.date <= '2026-12-10'),
    'off-cycle dates must not be counted as planned work');
});

test('rotation timeline respects effective bounds and safely ignores malformed cycles', () => {
  assert.deepEqual(buildRotationWorkEntries([
    {
      anchor_date: '2026-12-01',
      effective_from: '2026-12-03',
      effective_to: '2026-12-04',
      cycle_codes_json: '["D","D","O"]',
    },
    {
      anchor_date: '2026-12-01',
      effective_from: '2026-12-01',
      effective_to: null,
      cycle_codes_json: '{bad json',
    },
    {
      anchor_date: '2026-12-01',
      effective_from: '2026-12-01',
      effective_to: null,
      cycle_codes_json: '["D"]',
    },
  ], '2026-12-03', 2, 2), [
    { date: '2026-12-01', code: 'D' },
    { date: '2026-12-02', code: 'D' },
    { date: '2026-12-04', code: 'D' },
    { date: '2026-12-05', code: 'D' },
  ]);
});
