import { daysInMonth, dateStr } from './solver.js';

export function isValidCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function isValidMonth(value) {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

function csvCell(value) {
  let text = String(value ?? '');
  // Spreadsheet applications may execute cells beginning with formula
  // markers. Prefix dangerous user-controlled values before CSV quoting.
  if (/^[\t\r ]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function buildCsv(assignments, month) {
  const dayCount = daysInMonth(month);
  const byStaff = Object.create(null);
  for (const row of assignments) {
    if (!byStaff[row.staff_id]) {
      byStaff[row.staff_id] = {
        name: row.staff_name,
        department_id: row.roster_department_id || row.department_id,
        home_department_id: row.home_department_id || row.department_id,
        days: {},
      };
    }
    byStaff[row.staff_id].days[row.date] = row.shift_code === 'FSA'
      && row.coverage_department_id && row.coverage_shift_code
      ? 'FSA:' + row.coverage_department_id + '/' + row.coverage_shift_code
      : row.shift_code;
  }

  const header = ['Department', 'Staff', 'Home Team', ...Array.from({ length: dayCount }, (_, i) => dateStr(month, i + 1))];
  const lines = [header.map(csvCell).join(',')];
  for (const staffId of Object.keys(byStaff)) {
    const { name, department_id, home_department_id, days } = byStaff[staffId];
    const row = [department_id, name, home_department_id];
    for (let d = 1; d <= dayCount; d++) row.push(days[dateStr(month, d)] || '');
    lines.push(row.map(csvCell).join(','));
  }
  return lines.join('\n');
}


const PRIOR_WORK_CODES = new Set(['D','N','DC','NC','T','FSA','MD','MN']);

/**
 * Summarise the most recent continuous work/rest run for a person.
 * Rows may include assignments from more than one operational desk.
 * The last work type is retained even when the latest dates are off-days.
 */
const ROTATION_WORK_CODES = new Set(['D','N','DC','NC','T','FSA','MD','MN']);

/**
 * Expand effective-dated anchored home rotations into actual work entries.
 * Relief validation must account for work blocks even when no home roster
 * has yet been generated for those dates.
 */
export function buildRotationWorkEntries(patterns = [], centerDate, beforeDays = 8, afterDays = 8) {
  if (!isValidCalendarDate(centerDate)) return [];
  const dayMs = 86400000;
  const centerTs = Date.parse(centerDate + 'T00:00:00Z');
  const before = Number.isFinite(Number(beforeDays)) ? Math.max(0, Math.floor(Number(beforeDays))) : 8;
  const after = Number.isFinite(Number(afterDays)) ? Math.max(0, Math.floor(Number(afterDays))) : 8;
  const startTs = centerTs - before * dayMs;
  const endTs = centerTs + after * dayMs;
  const orderedPatterns = [...(patterns || [])].sort((a, b) =>
    String(b?.effective_from || '').localeCompare(String(a?.effective_from || ''))
  );
  // Select the newest effective pattern for every date, including O days.
  // A newer rest day must shadow an older still-open work pattern.
  const selectedByDate = new Map();

  for (const pattern of orderedPatterns) {
    let cycle;
    try { cycle = JSON.parse(pattern?.cycle_codes_json || '[]'); } catch { continue; }
    if (!Array.isArray(cycle) || cycle.length === 0) continue;
    const anchorTs = Date.parse(String(pattern?.anchor_date || '') + 'T00:00:00Z');
    if (!Number.isFinite(anchorTs)) continue;

    for (let dateTs = startTs; dateTs <= endTs; dateTs += dayMs) {
      const date = new Date(dateTs).toISOString().slice(0, 10);
      if (pattern.effective_from && date < pattern.effective_from) continue;
      if (pattern.effective_to && date > pattern.effective_to) continue;
      if (selectedByDate.has(date)) continue;
      const offset = Math.floor((dateTs - anchorTs) / dayMs);
      const code = cycle[((offset % cycle.length) + cycle.length) % cycle.length];
      selectedByDate.set(date, { date, code });
    }
  }

  return [...selectedByDate.values()]
    .filter(row => ROTATION_WORK_CODES.has(row.code))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function summarizePriorFinalStateRows(entries = []) {
  const rows = (entries || [])
    .filter(entry => typeof entry?.date === 'string')
    .map(entry => ({
      date: entry.date,
      code: entry.code || entry.coverage_shift_code || entry.shift_code,
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!rows.length) return null;

  const lastWork = rows.find(row => PRIOR_WORK_CODES.has(row.code));
  const lastShift = lastWork
    ? (['N','NC','MN'].includes(lastWork.code) ? 'night' : 'day')
    : null;

  const latestIsWork = PRIOR_WORK_CODES.has(rows[0].code);
  let consecutiveWork = 0;
  let consecutiveRestDays = 0;
  let previousDate = null;

  for (const row of rows) {
    if (previousDate) {
      const gap = Math.round(
        (Date.parse(previousDate + 'T00:00:00Z') - Date.parse(row.date + 'T00:00:00Z')) / 86400000
      );
      if (gap !== 1) break;
    }

    const isWork = PRIOR_WORK_CODES.has(row.code);
    if (latestIsWork) {
      if (!isWork) break;
      consecutiveWork++;
    } else {
      if (isWork) break;
      consecutiveRestDays++;
    }
    previousDate = row.date;
  }

  return { lastShift, consecutiveWork, consecutiveRestDays };
}
