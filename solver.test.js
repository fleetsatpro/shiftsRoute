import test from 'node:test';
import assert from 'node:assert/strict';
import { daysInMonth, dateStr, generateSchedule } from './solver.js';

const dept = {
  id: 'TEST', day_code: 'D', night_code: 'N',
  day_min: 1, day_max: 1, night_min: 1, night_max: 1,
  night_rest_rule: 1, weekend_staffed: 1,
};

test('calendar helpers handle leap years and zero padding', () => {
  assert.equal(daysInMonth('2024-02'), 29);
  assert.equal(daysInMonth('2025-02'), 28);
  assert.equal(dateStr('2026-03', 4), '2026-03-04');
});

test('month boundary: a prior-month night worker is not assigned day shift on day one', () => {
  const staff = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const result = generateSchedule({
    month: '2026-07',
    department: dept,
    staff,
    leaveByStaff: {},
    priorFinalState: { a: { lastShift: 'night', consecutiveWork: 1 } },
  });
  assert.notEqual(result.assignments.a['2026-07-01'], 'D');
});

test('month boundary: balancing cannot reintroduce a night-to-day violation', () => {
  const staff = Array.from({ length: 8 }, (_, i) => ({ id: `s${i}` }));
  const result = generateSchedule({
    month: '2026-07',
    department: { ...dept, day_min: 2, day_max: 2, night_min: 2, night_max: 2 },
    staff,
    leaveByStaff: {},
    priorFinalState: { s0: { lastShift: 'night', consecutiveWork: 1 } },
  });
  assert.notEqual(result.assignments.s0['2026-07-01'], 'D');
});

test('schedule contains exactly one assignment per staff/day and valid shift codes', () => {
  const staff = Array.from({ length: 8 }, (_, i) => ({ id: `s${i}` }));
  const result = generateSchedule({
    month: '2026-04',
    department: dept,
    staff,
    leaveByStaff: { s0: new Set(['2026-04-03']) },
  });
  for (const person of staff) {
    assert.equal(Object.keys(result.assignments[person.id]).length, 30);
    for (const code of Object.values(result.assignments[person.id])) {
      assert.ok(['D', 'N', 'O', 'L'].includes(code));
    }
  }
});


test('solver never assigns a night shift to day-only technical support', () => {
  const staff = [
    { id: 'a', can_day: 1, can_night: 0 },
    { id: 'b', can_day: 1, can_night: 1 },
    { id: 'c', can_day: 1, can_night: 1 },
    { id: 'd', can_day: 1, can_night: 1 },
  ];
  const result = generateSchedule({
    month: '2026-07',
    department: { ...dept, day_min: 1, day_max: 1, night_min: 1, night_max: 1 },
    staff,
    leaveByStaff: {},
  });
  assert.ok(Object.values(result.assignments.a).every(code => code !== 'N'));
});

test('solver honors configurable maximum consecutive work days', () => {
  const staff = [
    { id: 'a', can_day: 1, can_night: 0, max_consecutive_days: 2 },
    { id: 'b', can_day: 1, can_night: 1, max_consecutive_days: 5 },
    { id: 'c', can_day: 1, can_night: 1, max_consecutive_days: 5 },
    { id: 'd', can_day: 1, can_night: 1, max_consecutive_days: 5 },
  ];
  const result = generateSchedule({
    month: '2026-07',
    department: { ...dept, day_min: 1, day_max: 1, night_min: 1, night_max: 1 },
    staff,
    leaveByStaff: {},
  });
  let streak = 0;
  for (const code of Object.values(result.assignments.a)) {
    if (code === 'D' || code === 'N') streak++;
    else streak = 0;
    assert.ok(streak <= 2, 'day-only support exceeds configured work streak');
  }
});


test('exception-only night eligibility is limited to explicitly approved dates', () => {
  const staff = [
    { id: 'wayne', can_day: 1, can_night: 0, night_exception_dates: ['2026-07-01'] },
    { id: 'b', can_day: 1, can_night: 1 },
    { id: 'c', can_day: 1, can_night: 1 },
    { id: 'd', can_day: 1, can_night: 1 },
  ];
  const result = generateSchedule({
    month: '2026-07',
    department: { ...dept, day_min: 1, day_max: 1, night_min: 1, night_max: 1 },
    staff,
    leaveByStaff: {},
  });
  const nights = Object.entries(result.assignments.wayne).filter(([, code]) => code === 'N').map(([date]) => date);
  assert.ok(nights.every(date => date === '2026-07-01'));
});


test('approved Duty Ops team-cover assignment is fixed in the generated roster', () => {
  const staff = Array.from({ length: 8 }, (_, i) => ({ id: `s${i}`, can_day: 1, can_night: 1 }));
  const result = generateSchedule({
    month: '2026-07',
    department: { ...dept, day_min: 2, day_max: 2, night_min: 2, night_max: 2 },
    staff,
    leaveByStaff: {},
    preassignedAssignments: { '2026-07-01': 's0' },
  });
  assert.equal(result.assignments.s0['2026-07-01'], 'D');
});

test('reference roster preserves typed leave, trainee time and Field Supervisor relief', () => {
  const staff = [
    { id: 'alpha', name: 'Alpha', can_day: 1, can_night: 1, max_consecutive_days: 5 },
    { id: 'trainee', name: 'Trainee', can_day: 1, can_night: 1, max_consecutive_days: 5 },
    { id: 'field', name: 'Clinton Juma', can_day: 1, can_night: 1, max_consecutive_days: 5, relief_only: 1 },
  ];
  const result = generateSchedule({
    month: '2026-12',
    department: { id: 'ISOC', day_code: 'D', night_code: 'N', day_min: 1, day_max: 1, night_min: 1, night_max: 1, night_rest_rule: 1 },
    staff,
    leaveByStaff: { alpha: new Map([['2026-12-04', 'PL'], ['2026-12-05', 'ML'], ['2026-12-06', 'SL']]) },
    fixedAssignments: {
      trainee: { '2026-12-04': { shift_code: 'T' } },
      field: { '2026-12-05': { shift_code: 'FSA', coverage_department_id: 'ISOC', coverage_shift_code: 'N' } },
    },
  });
  assert.equal(result.assignments.alpha['2026-12-04'], 'PL');
  assert.equal(result.assignments.alpha['2026-12-05'], 'ML');
  assert.equal(result.assignments.alpha['2026-12-06'], 'SL');
  assert.equal(result.assignments.trainee['2026-12-04'], 'T');
  assert.equal(result.assignments.field['2026-12-05'], 'FSA');
  assert.equal(result.assignmentMeta.field['2026-12-05'].coverage_shift_code, 'N');
  assert.ok(result.totals.trainee.total >= 1, 'training counts as working time');
  assert.ok(result.totals.field.relief >= 1, 'Field Supervisor duty is reported separately');
});

test('relief-only cross-qualified staff are never used for routine fallback', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { id: 'ISOC', day_code: 'D', night_code: 'N', day_min: 1, day_max: 1, night_min: 0, night_max: 0, night_rest_rule: 1 },
    staff: [
      { id: 'primary', can_day: 0, can_night: 0, relief_only: 0 },
      { id: 'borrowed', can_day: 1, can_night: 1, relief_only: 1 },
    ],
  });
  assert.equal(result.assignments.borrowed['2026-12-01'], 'O');
  assert.ok(result.warnings.some(warning => warning.includes('0/1 available')));
});

test('fixed relief allocation is explicit and prevents a second regular shift on that date', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { id: 'ISOC', day_code: 'D', night_code: 'N', day_min: 1, day_max: 1, night_min: 0, night_max: 0 },
    staff: [
      { id: 'primary', can_day: 1, can_night: 1 },
      { id: 'borrowed', can_day: 1, can_night: 1, relief_only: 1 },
    ],
    fixedAssignments: { borrowed: { '2026-12-01': { shift_code: 'D', coverage_department_id: 'ISOC', coverage_shift_code: 'D' } } },
  });
  assert.equal(result.assignments.borrowed['2026-12-01'], 'D');
  assert.equal(result.assignments.primary['2026-12-01'], 'O');
});

test('balancing never converts an off-day on a relief-only colleague into routine coverage', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { id: 'ISOC', day_code: 'D', night_code: 'N', day_min: 1, day_max: 1, night_min: 0, night_max: 0, night_rest_rule: 1 },
    staff: [
      { id: 'primary-a', can_day: 1, can_night: 1, max_consecutive_days: 5 },
      { id: 'primary-b', can_day: 1, can_night: 1, max_consecutive_days: 5 },
      { id: 'relief-only', can_day: 1, can_night: 1, relief_only: 1, max_consecutive_days: 5 },
    ],
  });
  for (const code of Object.values(result.assignments['relief-only'])) assert.equal(code, 'O');
});

test('rotation fixed assignments preserve a full anchored cycle, including locked off days', () => {
  const cycle = ['D','D','N','N','O','O','O'];
  const fixedAssignments = { alpha: Object.create(null) };
  for (let day = 1; day <= 14; day++) {
    const date = '2026-12-' + String(day).padStart(2, '0');
    fixedAssignments.alpha[date] = {
      shift_code: cycle[(day - 1) % cycle.length],
      assignment_source: 'rotation',
    };
  }
  const result = generateSchedule({
    month: '2026-12',
    department: { id: 'ISOC', day_code: 'D', night_code: 'N', day_min: 0, day_max: 0, night_min: 0, night_max: 0, night_rest_rule: 1 },
    staff: [{ id: 'alpha', can_day: 1, can_night: 1, max_consecutive_days: 5 }],
    fixedAssignments,
  });
  for (let day = 1; day <= 14; day++) {
    const date = '2026-12-' + String(day).padStart(2, '0');
    assert.equal(result.assignments.alpha[date], cycle[(day - 1) % cycle.length]);
    if (day !== 5 && day !== 6 && day !== 7 && day !== 12 && day !== 13 && day !== 14) {
      assert.equal(result.assignmentMeta.alpha[date].assignment_source, 'rotation');
    }
  }
});

test('approved leave supersedes a locked rotation rest day without a warning', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { id: 'ISOC', day_code: 'D', night_code: 'N', day_min: 0, day_max: 0, night_min: 0, night_max: 0 },
    staff: [{ id: 'alpha', can_day: 1, can_night: 1 }],
    leaveByStaff: { alpha: new Map([['2026-12-05', 'PL']]) },
    fixedAssignments: { alpha: { '2026-12-05': { shift_code: 'O', assignment_source: 'rotation' } } },
  });
  assert.equal(result.assignments.alpha['2026-12-05'], 'PL');
  assert.ok(!result.warnings.some(warning => warning.includes('2026-12-05')));
});


test('trainee day marker obeys night-to-day recovery across the month boundary', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { id: 'ISOC', day_code: 'D', night_code: 'N', day_min: 0, day_max: 0, night_min: 0, night_max: 0, night_rest_rule: 1 },
    staff: [{ id: 'trainee', name: 'Trainee', can_day: 1, can_night: 1, max_consecutive_days: 5 }],
    priorFinalState: { trainee: { lastShift: 'night', consecutiveWork: 1 } },
    fixedAssignments: { trainee: { '2026-12-01': { shift_code: 'T' } } },
  });
  assert.equal(result.assignments.trainee['2026-12-01'], 'O');
  assert.ok(result.warnings.some(warning => warning.includes('fixed T') && warning.includes('rest policy')));
});


test('allocator skips a night-to-day-ineligible first candidate and fills with a compliant colleague', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { id: 'ISOC', day_code: 'D', night_code: 'N', day_min: 1, day_max: 1, night_min: 0, night_max: 0, night_rest_rule: 1 },
    staff: [
      { id: 'a-night', name: 'After night', can_day: 1, can_night: 1, max_consecutive_days: 5 },
      { id: 'b-ready', name: 'Ready colleague', can_day: 1, can_night: 1, max_consecutive_days: 5 },
    ],
    priorFinalState: { 'a-night': { lastShift: 'night', consecutiveWork: 1 } },
  });
  assert.equal(result.assignments['a-night']['2026-12-01'], 'O');
  assert.equal(result.assignments['b-ready']['2026-12-01'], 'D');
  assert.ok(!result.warnings.some(warning => warning.includes('only 0/1 available')));
});

test('allocator excludes a worker already at the consecutive-work maximum before computing coverage', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { id: 'SCE', day_code: 'DC', night_code: 'NC', day_min: 1, day_max: 1, night_min: 0, night_max: 0, night_rest_rule: 1 },
    staff: [
      { id: 'a-maxed', name: 'Maxed worker', can_day: 1, can_night: 1, max_consecutive_days: 5 },
      { id: 'b-ready', name: 'Ready colleague', can_day: 1, can_night: 1, max_consecutive_days: 5 },
    ],
    priorFinalState: { 'a-maxed': { lastShift: 'day', consecutiveWork: 5 } },
  });
  assert.equal(result.assignments['a-maxed']['2026-12-01'], 'O');
  assert.equal(result.assignments['b-ready']['2026-12-01'], 'DC');
  assert.ok(!result.warnings.some(warning => warning.includes('only 0/1 available')));
});


test('allocator reserves recovery before a future fixed day relief assignment', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { id: 'SCE', day_code: 'DC', night_code: 'NC', day_min: 1, day_max: 1, night_min: 1, night_max: 1, night_rest_rule: 1 },
    staff: [
      { id: 'a-relief', name: 'Relief controller', can_day: 1, can_night: 1, max_consecutive_days: 5 },
      { id: 'b-ready', name: 'Ready colleague', can_day: 1, can_night: 1, max_consecutive_days: 5 },
    ],
    fixedAssignments: {
      'a-relief': {
        '2026-12-18': {
          shift_code: 'FSA',
          coverage_department_id: 'ISOC',
          coverage_shift_code: 'D',
          assignment_source: 'relief',
        },
      },
    },
  });
  assert.notEqual(result.assignments['a-relief']['2026-12-17'], 'NC',
    'a night before a locked daytime relief assignment must be excluded');
  assert.equal(result.assignments['b-ready']['2026-12-17'], 'NC',
    'the allocator should use a compliant alternative when one exists');
  assert.equal(result.assignments['a-relief']['2026-12-18'], 'FSA');
});

test('allocator reserves consecutive-work capacity before future locked work', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { id: 'ISOC', day_code: 'D', night_code: 'N', day_min: 1, day_max: 1, night_min: 0, night_max: 0, night_rest_rule: 1 },
    staff: [
      { id: 'a-reserved', name: 'Reserved controller', can_day: 1, can_night: 1, max_consecutive_days: 5 },
      { id: 'b-ready', name: 'Ready colleague', can_day: 1, can_night: 1, max_consecutive_days: 5 },
    ],
    fixedAssignments: {
      'a-reserved': { '2026-12-18': { shift_code: 'D', assignment_source: 'relief' } },
    },
    priorFinalState: { 'a-reserved': { lastShift: 'day', consecutiveWork: 4 } },
  });
  assert.equal(result.assignments['a-reserved']['2026-12-17'], 'O',
    'the prior streak plus 17th and 18th would exceed five consecutive days');
  assert.equal(result.assignments['b-ready']['2026-12-17'], 'D');
});


test('unknown leave codes are rejected instead of being silently rewritten as generic leave', () => {
  assert.throws(() => generateSchedule({
    month: '2026-12',
    department: dept,
    staff: [{ id: 'alpha', can_day: 1, can_night: 1 }],
    leaveByStaff: { alpha: new Map([['2026-12-03', 'UNKNOWN']]) },
  }), /Unsupported leave code "UNKNOWN"/);
});

test('planned leave supersedes a generated rotation workday and leaves coverage to the audit', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { ...dept, day_min: 0, day_max: 0, night_min: 0, night_max: 0 },
    staff: [{ id: 'alpha', name: 'Alpha', can_day: 1, can_night: 1 }],
    leaveByStaff: { alpha: new Map([['2026-12-03', 'SL']]) },
    fixedAssignments: {
      alpha: { '2026-12-03': { shift_code: 'D', assignment_source: 'rotation' } },
    },
  });
  assert.equal(result.assignments.alpha['2026-12-03'], 'SL');
  assert.equal(result.fixedConflicts.length, 0);
});


test('hard minimum coverage audit reports every under-filled calendar day and night', () => {
  const result = generateSchedule({
    month: '2026-02',
    department: { id: 'ISOC', day_code: 'D', night_code: 'N', day_min: 3, day_max: 3, night_min: 3, night_max: 3, night_rest_rule: 1 },
    staff: [],
  });
  assert.equal(result.coverageShortfalls.length, 56);
  assert.deepEqual(result.coverageShortfalls[0], {
    date: '2026-02-01', department_id: 'ISOC', shift_code: 'D',
    shift_type: 'day', covered: 0, minimum: 3, shortfall: 3,
  });
  assert.deepEqual(result.coverageShortfalls[1], {
    date: '2026-02-01', department_id: 'ISOC', shift_code: 'N',
    shift_type: 'night', covered: 0, minimum: 3, shortfall: 3,
  });
  assert.ok(result.warnings.some(warning => warning.includes('HARD MINIMUM NOT MET')));
});

test('trainee marker does not count as independent staffing toward a hard minimum', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { id: 'SCE', day_code: 'DC', night_code: 'NC', day_min: 2, day_max: 2, night_min: 0, night_max: 0, night_rest_rule: 1 },
    staff: [
      { id: 'qualified', can_day: 1, can_night: 0, max_consecutive_days: 5 },
      { id: 'trainee', can_day: 1, can_night: 0, max_consecutive_days: 5 },
    ],
    fixedAssignments: { trainee: { '2026-12-01': { shift_code: 'T', assignment_source: 'training' } } },
  });
  const shortfall = result.coverageShortfalls.find(item => item.date === '2026-12-01' && item.shift_type === 'day');
  assert.deepEqual(shortfall, {
    date: '2026-12-01', department_id: 'SCE', shift_code: 'DC',
    shift_type: 'day', covered: 1, minimum: 2, shortfall: 1,
  });
});

test('approved Field Supervisor assignment counts only against its recorded target shift', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { id: 'ISOC', day_code: 'D', night_code: 'N', day_min: 3, day_max: 3, night_min: 0, night_max: 0, night_rest_rule: 1 },
    staff: [
      { id: 'one', can_day: 1, can_night: 0, max_consecutive_days: 5 },
      { id: 'two', can_day: 1, can_night: 0, max_consecutive_days: 5 },
      { id: 'field', can_day: 1, can_night: 0, max_consecutive_days: 5, relief_only: 1 },
    ],
    fixedAssignments: {
      field: {
        '2026-12-01': {
          shift_code: 'FSA', coverage_department_id: 'ISOC',
          coverage_shift_code: 'D', assignment_source: 'field_supervisor',
        },
      },
    },
  });
  assert.ok(!result.coverageShortfalls.some(item => item.date === '2026-12-01' && item.shift_type === 'day'));
  assert.equal(result.assignmentMeta.field['2026-12-01'].coverage_department_id, 'ISOC');
  assert.equal(result.assignmentMeta.field['2026-12-01'].coverage_shift_code, 'D');
});


test('future locked assignments constrain earlier fixed assignments regardless of input order', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { ...dept, day_min: 0, day_max: 0, night_min: 0, night_max: 0 },
    staff: [{ id: 'alpha', can_day: 1, can_night: 1, min_recovery_days: 4 }],
    fixedAssignments: { alpha: {
      '2026-12-05': { shift_code: 'N', assignment_source: 'rotation' },
      '2026-12-01': { shift_code: 'D', assignment_source: 'rotation' },
    } },
  });
  assert.equal(result.fixedConflicts.length, 1);
  assert.equal(result.fixedConflicts[0].date, '2026-12-01');
});

test('Duty Ops preassignments carry explicit receiving-desk coverage metadata', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { ...dept, id: 'SCE', day_code: 'DC', night_code: 'NC', day_min: 0, day_max: 0, night_min: 0, night_max: 0 },
    staff: [{ id: 'manager', role: 'duty_ops_manager', can_day: 1, can_night: 0, relief_only: 1 }],
    preassignedAssignments: { '2026-12-01': 'manager' },
  });
  assert.equal(result.assignments.manager['2026-12-01'], 'DC');
  assert.equal(result.assignmentMeta.manager['2026-12-01'].coverage_department_id, 'SCE');
  assert.equal(result.assignmentMeta.manager['2026-12-01'].coverage_shift_code, 'DC');
  assert.equal(result.assignmentMeta.manager['2026-12-01'].assignment_source, 'duty_ops');
});

test('four full recovery days are required between work blocks', () => {
  const staff = [{ id: 'alpha', can_day: 1, can_night: 1, min_recovery_days: 4, max_consecutive_days: 5 }];
  const department = { ...dept, day_min: 0, day_max: 0, night_min: 0, night_max: 0 };
  const tooSoon = generateSchedule({
    month: '2026-12', department, staff,
    fixedAssignments: { alpha: {
      '2026-12-01': { shift_code: 'D', assignment_source: 'rotation' },
      '2026-12-05': { shift_code: 'N', assignment_source: 'rotation' },
    } },
  });
  assert.equal(tooSoon.fixedConflicts.length, 1);
  assert.equal(tooSoon.fixedConflicts[0].date, '2026-12-01');

  const recovered = generateSchedule({
    month: '2026-12', department, staff,
    fixedAssignments: { alpha: {
      '2026-12-01': { shift_code: 'D', assignment_source: 'rotation' },
      '2026-12-06': { shift_code: 'N', assignment_source: 'rotation' },
    } },
  });
  assert.equal(recovered.fixedConflicts.length, 0);
  assert.equal(recovered.assignments.alpha['2026-12-06'], 'N');
});

test('day and night cannot be mixed inside one continuous work block', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { ...dept, day_min: 0, day_max: 0, night_min: 0, night_max: 0 },
    staff: [{ id: 'alpha', can_day: 1, can_night: 1, min_recovery_days: 4 }],
    fixedAssignments: { alpha: {
      '2026-12-01': { shift_code: 'D', assignment_source: 'rotation' },
      '2026-12-02': { shift_code: 'N', assignment_source: 'rotation' },
    } },
  });
  assert.equal(result.fixedConflicts.length, 1);
  assert.equal(result.fixedConflicts[0].date, '2026-12-01');
});

test('month boundary carries through recovery already earned in prior month', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { ...dept, day_min: 0, day_max: 0, night_min: 0, night_max: 0 },
    staff: [{ id: 'alpha', can_day: 1, can_night: 1, min_recovery_days: 4 }],
    priorFinalState: { alpha: { lastShift: 'night', consecutiveWork: 0, consecutiveRestDays: 3 } },
    fixedAssignments: { alpha: {
      '2026-12-02': { shift_code: 'D', assignment_source: 'rotation' },
    } },
  });
  assert.equal(result.fixedConflicts.length, 0);
  assert.equal(result.assignments.alpha['2026-12-02'], 'D');
});

test('month boundary blocks work when prior rest is shorter than the minimum', () => {
  const result = generateSchedule({
    month: '2026-12',
    department: { ...dept, day_min: 0, day_max: 0, night_min: 0, night_max: 0 },
    staff: [{ id: 'alpha', can_day: 1, can_night: 1, min_recovery_days: 4 }],
    priorFinalState: { alpha: { lastShift: 'night', consecutiveWork: 0, consecutiveRestDays: 2 } },
    fixedAssignments: { alpha: {
      '2026-12-01': { shift_code: 'D', assignment_source: 'rotation' },
    } },
  });
  assert.equal(result.fixedConflicts.length, 1);
});

test('staggered ISOC pattern guarantees three days and three nights throughout its cycle', () => {
  const standard='DDDDDOOOONNNNNOOOO';
  const reduced='DDDDOOOOONNNNOOOOO';
  const phases=[[2,standard],[4,standard],[5,standard],[12,standard],[13,standard],[9,reduced],[0,standard],[7,standard],[10,standard],[15,standard],[17,standard]];
  const cycles=phases.map(([phase,base])=>Array.from({length:base.length},(_,i)=>base[(i-phase+base.length)%base.length]));
  for(let day=0;day<18;day++){
    const codes=cycles.map(cycle=>cycle[day]);
    assert.equal(codes.filter(code=>code==='D').length,3);
    assert.equal(codes.filter(code=>code==='N').length,3);
  }
});

test('rephased SCE cycles use desk-native codes, preserve 1DC/1NC daily and put Chebet on the final day of her 23 December block', () => {
  const base='DDDDDOOOOONNNNNOOOOO';
  const phases=[18,3,8,13];
  const cycles=phases.map(phase=>Array.from({length:base.length},(_,i)=>base[(i-phase+base.length)%base.length]));
  for(let day=0;day<20;day++){
    const codes=cycles.map(cycle=>cycle[day]==='D'?'DC':cycle[day]==='N'?'NC':'O');
    assert.equal(codes.filter(code=>code==='DC').length,1);
    assert.equal(codes.filter(code=>code==='NC').length,1);
    assert.ok(codes.every(code=>['DC','NC','O'].includes(code)));
  }
  assert.equal(cycles[0][2], 'D', 'Chebet is rostered DC on 23 December');
  assert.deepEqual(cycles[0].slice(3,8), ['O','O','O','O','O'],
    'Chebet receives five full recovery days after 23 December');
});

test('36-day complementary Duty Ops cycles provide one primary manager per date and a safe relief window for each manager', () => {
  const hilda='DDDDOOOODDDDDOOOOODDDDDOOOODDDDOOOOO';
  const hildaCycle=[...hilda].map(code=>code==='D'?'MD':'O');
  const patrickCycle=hildaCycle.map(code=>code==='MD'?'O':'MD');
  assert.equal(hildaCycle.length,36);
  assert.equal(patrickCycle.length,36);
  for(let day=0;day<36;day++){
    assert.equal(Number(hildaCycle[day]==='MD')+Number(patrickCycle[day]==='MD'),1);
  }
  const maxRun=cycle=>{
    const extended=[...cycle,...cycle.slice(0,5)];
    let best=0,run=0,last=null;
    for(const code of extended){if(code===last)run++;else{run=1;last=code;}best=Math.max(best,run);}
    return best;
  };
  const reliefWindows=cycle=>{
    const dates=[];
    for(let day=0;day<36;day++){
      const priorFour=Array.from({length:4},(_,k)=>cycle[(day-k-1+36)%36]);
      const nextFour=Array.from({length:4},(_,k)=>cycle[(day+k+1)%36]);
      const dayAfterBlock=cycle[(day+5)%36];
      if(cycle[day]==='O'&&priorFour.every(code=>code==='O')
        &&nextFour.every(code=>code==='MD')&&dayAfterBlock==='O')dates.push(day+1);
    }
    return dates;
  };
  assert.ok(maxRun(hildaCycle)<=5);
  assert.ok(maxRun(patrickCycle)<=5);
  assert.deepEqual(reliefWindows(hildaCycle),[36]);
  assert.deepEqual(reliefWindows(patrickCycle),[23]);
});
