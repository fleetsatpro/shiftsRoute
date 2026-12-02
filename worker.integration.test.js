import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import shiftsRouteWorker from './index.js';
import publicRouterWorker from './public-router/worker.js';

const config = 'wrangler.routesa.preview.toml';
const database = 'raw-ter-shift-preview';
const baseUrl = 'http://127.0.0.1:8788';
const enrollmentCode = 'local-worker-integration-enrollment-code';

function wrangler(args, persistDir) {
  const result = spawnSync('npx', [
    'wrangler', ...args, '--config', config, '--persist-to', persistDir,
  ], { encoding: 'utf8', timeout: 120_000 });
  if (result.status !== 0) {
    throw new Error([
      `wrangler ${args.join(' ')} failed (exit ${result.status})`,
      result.stdout,
      result.stderr,
    ].filter(Boolean).join('\n'));
  }
  return result.stdout;
}

async function waitForWorker(child) {
  const deadline = Date.now() + 30_000;
  let lastError;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('Wrangler dev exited before becoming healthy');
    try {
      const response = await fetch(baseUrl + '/api/health');
      if (response.ok) return;
      lastError = new Error(`Health endpoint returned ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw lastError || new Error('Timed out waiting for local Worker');
}


test('workers.dev origin rejects direct traffic and accepts only the bridge secret', async () => {
  const secret = 'test-shiftsroute-origin-secret-32-bytes';
  const env = { SHIFTSROUTE_ORIGIN_SECRET: secret };
  const url = 'https://shiftsroutes.griphilgaming.workers.dev/api/health';

  const missing = await shiftsRouteWorker.fetch(new Request(url), env, {});
  assert.equal(missing.status, 404);

  const incorrect = await shiftsRouteWorker.fetch(new Request(url, {
    headers: { 'x-shiftsroute-origin-secret': 'attacker-controlled-value' },
  }), env, {});
  assert.equal(incorrect.status, 404);

  const authorized = await shiftsRouteWorker.fetch(new Request(url, {
    headers: { 'x-shiftsroute-origin-secret': secret },
  }), env, {});
  assert.equal(authorized.status, 200);
  assert.deepEqual((await authorized.json()).ok, true);
});

test('public bridge replaces client origin credentials with its secret binding', async () => {
  const originalFetch = globalThis.fetch;
  const secret = 'server-side-shiftsroute-origin-secret-32-bytes';
  let forwardedRequest;
  globalThis.fetch = async request => {
    forwardedRequest = request;
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const response = await publicRouterWorker.fetch(new Request(
      'https://wsishifts.sonalit.com/api/health',
      { headers: { 'x-shiftsroute-origin-secret': 'attacker-controlled-value' } },
    ), { SHIFTSROUTE_ORIGIN_SECRET: secret });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-shiftsroute-upstream'), 'shiftsroutes');
    assert.equal(forwardedRequest.headers.get('x-shiftsroute-origin-secret'), secret);
    assert.equal(forwardedRequest.headers.get('x-forwarded-host'), 'wsishifts.sonalit.com');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('public bridge fails closed when its origin secret is missing', async () => {
  const response = await publicRouterWorker.fetch(
    new Request('https://wsishifts.sonalit.com/api/health'),
    {},
  );
  assert.equal(response.status, 503);
});

test('real Worker + isolated local D1: enrollment, authentication, authorization and logout', async () => {
  const persistDir = await mkdtemp(join(tmpdir(), 'shiftsroute-d1-'));
  let worker;
  try {
    // The preview config is deliberate: this test must never point at production D1.
    wrangler(['d1', 'migrations', 'apply', database, '--local'], persistDir);
    const enrollmentCodes = {
      charles: enrollmentCode,
      griffin: 'local-griffin-enrollment-code',
      hilda: 'local-hilda-enrollment-code',
      mukasa: 'local-mukasa-enrollment-code',
      mercy: 'local-mercy-enrollment-code',
      'mercy-dorice': 'local-mercy-dorice-enrollment-code',
      'clinton-juma': 'local-clinton-enrollment-code',
      wayne: 'local-wayne-enrollment-code',
      joan: 'local-joan-enrollment-code',
    };
    const enrollmentUpdates = Object.entries(enrollmentCodes).map(([id, code]) =>
      `UPDATE staff SET enrollment_hash = '${createHash('sha256').update(code).digest('hex')}' WHERE id = '${id}' AND pin_set = 0;`
    ).join(' ');
    wrangler(['d1', 'execute', database, '--local', '--command', enrollmentUpdates], persistDir);

    worker = spawn('npx', [
      'wrangler', 'dev', '--local', '--ip', '127.0.0.1', '--port', '8788',
      '--config', config, '--persist-to', persistDir, '--log-level', 'error',
    ], { stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    let workerLogs = '';
    worker.stdout.on('data', chunk => { workerLogs += chunk.toString(); });
    worker.stderr.on('data', chunk => { workerLogs += chunk.toString(); });
    await waitForWorker(worker).catch(error => { throw new Error(`${error.message}\n${workerLogs}`); });

    const health = await fetch(baseUrl + '/api/health');
    assert.deepEqual((await health.json()).ok, true);

    const peopleResponse = await fetch(baseUrl + '/api/auth/people');
    assert.equal(peopleResponse.status, 200);
    const people = await peopleResponse.json();
    assert.ok(people.some(person => person.id === 'charles' && person.pin_set === 0));

    const enroll = await fetch(baseUrl + '/api/auth/set-pin', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ staff_id: 'charles', pin: '483920', enrollment_code: enrollmentCode }),
    });
    assert.equal(enroll.status, 201, await enroll.clone().text());
    const sessionCookie = enroll.headers.get('set-cookie')?.split(';')[0];
    assert.match(sessionCookie || '', /^roc_session=[a-f0-9]{64}$/);

    const me = await fetch(baseUrl + '/api/auth/me', { headers: { cookie: sessionCookie } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).id, 'charles');

    const concurrentEnrollments = await Promise.all([
      fetch(baseUrl + '/api/auth/set-pin', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ staff_id: 'joan', pin: '725381', enrollment_code: enrollmentCodes.joan }),
      }),
      fetch(baseUrl + '/api/auth/set-pin', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ staff_id: 'joan', pin: '725382', enrollment_code: enrollmentCodes.joan }),
      }),
    ]);
    assert.deepEqual(concurrentEnrollments.map(response => response.status).sort((a,b) => a-b), [201,409]);
    assert.equal(concurrentEnrollments.filter(response => response.headers.get('set-cookie')).length, 1,
      'a single-use enrollment code must create at most one authenticated session');

    const scopedStaff = await fetch(baseUrl + '/api/staff?department=ISOC', { headers: { cookie: sessionCookie } });
    assert.equal(scopedStaff.status, 200);
    const staffRows = await scopedStaff.json();
    assert.ok(staffRows.length >= 10);
    assert.ok(staffRows.every(person => ['ISOC','ROC'].includes(person.department_id)));
    assert.ok(staffRows.some(person => person.id === 'mukasa' && person.department_id === 'ROC'));

    const deniedCrossDepartment = await fetch(baseUrl + '/api/staff?department=SCE', { headers: { cookie: sessionCookie } });
    assert.equal(deniedCrossDepartment.status, 200);
    const ownScope = await deniedCrossDepartment.json();
    assert.ok(ownScope.every(person => ['ISOC','ROC'].includes(person.department_id)));
    assert.ok(ownScope.some(person => person.id === 'mukasa'), 'cross-qualified Duty Ops Manager should be visible in ISOC roster');

    const badLogin = await fetch(baseUrl + '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ staff_id: 'charles', pin: '000000' }),
    });
    assert.equal(badLogin.status, 401);

    const goodLogin = await fetch(baseUrl + '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ staff_id: 'charles', pin: '483920' }),
    });
    assert.equal(goodLogin.status, 200);
    const freshCookie = goodLogin.headers.get('set-cookie')?.split(';')[0];
    assert.match(freshCookie || '', /^roc_session=[a-f0-9]{64}$/);

    const logout = await fetch(baseUrl + '/api/auth/logout', {
      method: 'POST', headers: { cookie: freshCookie },
    });
    assert.equal(logout.status, 200);
    const afterLogout = await fetch(baseUrl + '/api/auth/me', { headers: { cookie: freshCookie } });
    assert.equal(afterLogout.status, 401);

    async function enrollAccount(staff_id, pin, code) {
      const response = await fetch(baseUrl + '/api/auth/set-pin', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ staff_id, pin, enrollment_code: code }),
      });
      assert.equal(response.status, 201, await response.clone().text());
      return response.headers.get('set-cookie')?.split(';')[0];
    }

    const griffinCookie = await enrollAccount('griffin', '624810', enrollmentCodes.griffin);
    const griffinProfileResponse = await fetch(baseUrl + '/api/auth/me', { headers: { cookie: griffinCookie } });
    assert.equal(griffinProfileResponse.status, 200);
    const griffinProfile = await griffinProfileResponse.json();
    assert.equal(griffinProfile.role, 'admin');
    assert.ok(griffinProfile.permissions.includes('system.configure'));
    assert.equal(griffinProfile.authority_level, 1000);

    // Prior published Off rows must not be counted as work in the next
    // month's Duty Ops consecutive-day calculation.
    wrangler(['d1','execute',database,'--local','--command',
      "INSERT INTO schedules (id,month,generated_at,status,notes,department_id) " +
      "VALUES ('prior-off-only','2026-11','2026-11-30T23:59:00.000Z','published','Off-only DOM history','ROC'); " +
      "WITH RECURSIVE days(n) AS (SELECT 24 UNION ALL SELECT n+1 FROM days WHERE n<30) " +
      "INSERT INTO shift_assignments (id,schedule_id,staff_id,date,shift_code,is_manual_override) " +
      "SELECT 'prior-off-' || staff.id || '-' || days.n,'prior-off-only',staff.id," +
      "'2026-11-' || printf('%02d',days.n),'O',0 FROM staff CROSS JOIN days " +
      "WHERE staff.id IN ('hilda','patrick');"
    ], persistDir);

    const rotaGenerate = await fetch(baseUrl + '/api/workforce/duty-rota/generate', {
      method: 'POST', headers: { cookie: griffinCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ month: '2026-12' }),
    });
    assert.equal(rotaGenerate.status, 200, await rotaGenerate.clone().text());
    const rotaResult = await rotaGenerate.json();
    assert.equal(rotaResult.assigned_days, 31);
    assert.equal(rotaResult.uncovered_dates.length, 0);
    const rotaResponse = await fetch(baseUrl + '/api/workforce/duty-rota?month=2026-12', { headers: { cookie: griffinCookie } });
    assert.equal(rotaResponse.status, 200);
    const rotaRows = await rotaResponse.json();
    assert.equal(rotaRows.length, 31);
    assert.ok(rotaRows.every(row => row.manager_staff_id && row.status === 'assigned'));
    assert.ok(rotaRows.every(row => row.coverage_department_id === 'SCE'),
      'the primary Duty Ops rota supplies SCE day cover; ISOC is maintained by its own 3D/3N rotation');
    assert.deepEqual(new Set(rotaRows.map(row => row.manager_staff_id)), new Set(['hilda','patrick']));

    const malformedManualRota = await fetch(baseUrl + '/api/workforce/duty-rota', {
      method: 'POST', headers: { cookie: griffinCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ duty_date: '2027-1-2', manager_staff_id: 'hilda', assignment_type: 'floating', reason: 'Malformed date regression test' }),
    });
    assert.equal(malformedManualRota.status, 400, await malformedManualRota.clone().text());
    const validManualRota = await fetch(baseUrl + '/api/workforce/duty-rota', {
      method: 'POST', headers: { cookie: griffinCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        duty_date: '2027-01-02', manager_staff_id: 'patrick',
        assignment_type: 'team_cover', coverage_department_id: 'SCE',
        reason: 'Pattern-authorised primary SCE day cover',
      }),
    });
    assert.equal(validManualRota.status, 201, await validManualRota.clone().text());
    for (const managerId of ['hilda','patrick']) {
      let streak = 0;
      for (const row of rotaRows) {
        if (row.manager_staff_id === managerId) streak++;
        else streak = 0;
        assert.ok(streak <= 5, managerId + ' exceeds the configured Duty Ops work streak');
      }
    }

    const hildaCookie = await enrollAccount('hilda', '624811', enrollmentCodes.hilda);
    const hildaProfile = await (await fetch(baseUrl + '/api/auth/me', { headers: { cookie: hildaCookie } })).json();
    assert.equal(hildaProfile.role, 'duty_ops_manager');
    assert.ok(hildaProfile.permissions.includes('system.configure'));
    assert.ok(hildaProfile.permissions.includes('schedules.publish'));
    assert.equal(hildaProfile.authority_level, 900);

    const hildaOverview = await fetch(baseUrl + '/api/workforce/overview', { headers: { cookie: hildaCookie } });
    assert.equal(hildaOverview.status, 200);
    const protectedSuperior = await fetch(baseUrl + '/api/staff/griffin', {
      method: 'PATCH', headers: { cookie: hildaCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Not Griffin' }),
    });
    assert.equal(protectedSuperior.status, 403);

    const mercyCookie = await enrollAccount('mercy', '624812', enrollmentCodes.mercy);
    const wayneCookie = await enrollAccount('wayne', '624815', enrollmentCodes.wayne);
    const wayneProfile = await (await fetch(baseUrl + '/api/auth/me', { headers: { cookie: wayneCookie } })).json();
    assert.equal(wayneProfile.role, 'technical_assistant');
    const mercyProfile = await (await fetch(baseUrl + '/api/auth/me', { headers: { cookie: mercyCookie } })).json();
    assert.equal(mercyProfile.role, 'hr');
    const hrDirectory = await fetch(baseUrl + '/api/hr/staff', { headers: { cookie: mercyCookie } });
    assert.equal(hrDirectory.status, 200);
    const hrStaffRows = await hrDirectory.json();
    assert.ok(hrStaffRows.some(person => person.id === 'mercy' && person.department_id === 'HR' && person.role === 'hr'));
    assert.ok(hrStaffRows.some(person => person.id === 'mercy-dorice' && person.department_id === 'ISOC' && person.role === 'staff'));
    assert.ok(hrStaffRows.some(person => person.id === 'clinton-juma' && person.active === 1));
    assert.ok(hrStaffRows.some(person => person.id === 'david' && person.active === 0 && person.employment_end_date === '2026-11-30'));

    const overviewPayload = await hildaOverview.json();
    assert.ok(overviewPayload.qualifications.some(q => q.staff_id === 'griffin' && q.department_id === 'ISOC' && q.relief_only === 1));
    assert.ok(overviewPayload.qualifications.some(q => q.staff_id === 'benson' && q.department_id === 'SCE' && q.relief_only === 1));
    assert.ok(overviewPayload.qualifications.some(q => q.staff_id === 'joan' && q.department_id === 'SCE' && q.relief_only === 1));
    assert.ok(overviewPayload.qualifications.some(q => q.staff_id === 'wayne' && q.department_id === 'SCE' && q.relief_only === 1));
    assert.ok(overviewPayload.qualifications.some(q => q.staff_id === 'patrick' && q.department_id === 'ISOC'
      && q.can_day === 1 && q.can_night === 0 && q.relief_only === 1),
    'Patrick may cover a verified ISOC day shortage only as approved relief');
    assert.ok(overviewPayload.qualifications.some(q => q.staff_id === 'mercy-dorice' && q.department_id === 'SCE' && q.relief_only === 1));
    const clintonQualification = overviewPayload.qualifications.filter(q => q.staff_id === 'clinton-juma');
    assert.deepEqual(new Set(clintonQualification.map(q => q.department_id)), new Set(['ISOC','SCE']));
    assert.ok(clintonQualification.every(q => q.designation === 'Field Supervisor' && q.relief_capable === 1));
    assert.ok(overviewPayload.staff.some(person => person.id === 'david' && person.active === 0));

    const hrRosterAdmin = await fetch(baseUrl + '/api/schedules/generate', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ month: '2026-12', department_id: 'ISOC' }),
    });
    assert.equal(hrRosterAdmin.status, 403);

    // Routine ISOC generation must never use the SCE relief-only pool.
    const generateDepartment = async department_id => {
      const response = await fetch(baseUrl + '/api/schedules/generate', {
        method: 'POST', headers: { cookie: griffinCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ month: '2026-12', department_id }),
      });
      assert.equal(response.status, 201, await response.clone().text());
      const created = await response.json();
      return await (await fetch(baseUrl + '/api/schedules/' + created.schedule_id, { headers: { cookie: griffinCookie } })).json();
    };
    const initialSce = await generateDepartment('SCE');
    const initialIsoc = await generateDepartment('ISOC');

    const coverageCount = (schedule, date, code, departmentId, excludeManagers = false) =>
      schedule.assignments.filter(row => {
        const target = row.coverage_department_id || row.department_id;
        const effectiveCode = row.coverage_shift_code || row.shift_code;
        return row.date === date && target === departmentId && effectiveCode === code
          && !['O','L','PL','ML','SL'].includes(row.shift_code)
          && (!excludeManagers || row.role !== 'duty_ops_manager');
      }).length;
    for (let day=1;day<=31;day++) {
      const date='2026-12-'+String(day).padStart(2,'0');
      assert.equal(coverageCount(initialIsoc,date,'D','ISOC'),3,
        date+' must retain exactly three ISOC day controllers');
      assert.equal(coverageCount(initialIsoc,date,'N','ISOC'),3,
        date+' must retain exactly three ISOC night controllers');
      assert.equal(coverageCount(initialSce,date,'DC','SCE',true),1,
        date+' must have one independent SCE day controller');
      assert.equal(coverageCount(initialSce,date,'NC','SCE'),1,
        date+' must have one independent SCE night controller');
      assert.equal(coverageCount(initialSce,date,'DC','SCE'),2,
        date+' must have one additional primary Duty Ops day cover');
    }

    // 23 December is Patrick's safe second-manager relief opportunity:
    // four full off days (19–22 Dec) follow his 14–18 Dec primary block,
    // then the 23 Dec relief sits immediately before his 24–27 Dec primary block.
    // Hilda remains on primary day duty; Patrick is the second manager only if
    // a real SCE day shortage is recorded.
    const managerReliefDate = '2026-12-23';

    const noShortageManagerRelief = await fetch(baseUrl + '/api/workforce/relief-assignments', {
      method: 'POST',
      headers: { cookie: hildaCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id: 'patrick', duty_date: managerReliefDate, target_department_id: 'SCE',
        shift_code: 'DC', display_code: 'DC',
        reason: 'Check whether a second Duty Ops Manager is justified by a real SCE shortage',
      }),
    });
    assert.equal(noShortageManagerRelief.status, 409, await noShortageManagerRelief.clone().text());
    assert.match((await noShortageManagerRelief.json()).error, /already meets its minimum/i);

    // Chebet is the single core SCE day controller on 21 December. Approved
    // leave reduces actual coverage to one; Hilda remains the primary manager.
    const chebetAbsence = await fetch(baseUrl + '/api/leave', {
      method: 'POST',
      headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id: 'chebet', date: managerReliefDate, status: 'approved', leave_type: 'SL',
      }),
    });
    assert.equal(chebetAbsence.status, 201, await chebetAbsence.clone().text());

    const patrickManagerRelief = await fetch(baseUrl + '/api/workforce/relief-assignments', {
      method: 'POST',
      headers: { cookie: hildaCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id: 'patrick', duty_date: managerReliefDate, target_department_id: 'SCE',
        shift_code: 'DC', display_code: 'DC',
        reason: 'Chebet absent; Patrick is second manager filling the verified SCE day shortage',
      }),
    });
    assert.equal(patrickManagerRelief.status, 201, await patrickManagerRelief.clone().text());
    const patrickReliefRecord = await patrickManagerRelief.json();
    const patrickReliefApproval = await fetch(baseUrl + '/api/workforce/relief-assignments/' + patrickReliefRecord.id, {
      method: 'PATCH',
      headers: { cookie: griffinCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(patrickReliefApproval.status, 200, await patrickReliefApproval.clone().text());

    const managerRelievedSce = await generateDepartment('SCE');
    const primaryManagerRow = managerRelievedSce.assignments.find(row =>
      row.staff_id === 'hilda' && row.date === managerReliefDate && row.shift_code === 'DC'
      && row.coverage_department_id === 'SCE' && row.coverage_shift_code === 'DC'
      && row.assignment_source === 'duty_ops');
    assert.ok(primaryManagerRow, 'Hilda remains the single primary SCE Duty Ops Manager');
    const patrickSceReliefRow = managerRelievedSce.assignments.find(row =>
      row.staff_id === 'patrick' && row.date === managerReliefDate && row.shift_code === 'DC'
      && row.coverage_department_id === 'SCE' && row.coverage_shift_code === 'DC'
      && row.assignment_source === 'relief');
    assert.ok(patrickSceReliefRow,
      'Patrick appears as the second manager only through the approved shortage-relief record');
    const managerDayRows = managerRelievedSce.assignments.filter(row =>
      row.date === managerReliefDate && row.coverage_department_id === 'SCE'
      && (row.coverage_shift_code || row.shift_code) === 'DC'
      && !['O','L','PL','ML','SL'].includes(row.shift_code));
    assert.equal(managerDayRows.length, 2,
      'the SCE day shift has exactly one primary manager plus one approved reliever');

    const updatedDutyRotaResponse = await fetch(baseUrl + '/api/workforce/duty-rota?month=2026-12', {
      headers: { cookie: griffinCookie },
    });
    assert.equal(updatedDutyRotaResponse.status, 200);
    const updatedDutyRota = await updatedDutyRotaResponse.json();
    const primaryDuty = updatedDutyRota.find(row => row.duty_date === managerReliefDate);
    assert.equal(primaryDuty?.status, 'assigned');
    assert.equal(primaryDuty?.manager_staff_id, 'hilda',
      'Patrick’s relief does not replace Hilda’s primary manager assignment');
    for (const [schedule, departmentId] of [[initialSce, 'SCE'], [initialIsoc, 'ISOC']]) {
      for (const row of schedule.assignments.filter(item => item.role === 'duty_ops_manager' && item.shift_code !== 'O')) {
        assert.ok(rotaRows.some(duty => duty.manager_staff_id === row.staff_id
          && duty.duty_date === row.date && duty.coverage_department_id === departmentId),
        'a Duty Ops Manager may cover a desk only on an explicit team-cover rota date');
      }
    }
    assert.ok(!initialIsoc.assignments.some(row => row.staff_id === 'griffin'),
      'SCE staff must not appear as routine ISOC primary staffing');
    assert.ok(!initialIsoc.assignments.some(row => row.staff_id === 'murad'),
      'SCE staff must not be used as a routine ISOC fallback');

    assert.ok(!initialSce.assignments.some(row => row.staff_id === 'wayne'),
      'Wayne must not appear in the ordinary SCE controller rota');
    assert.ok(!initialIsoc.assignments.some(row => row.staff_id === 'wayne'),
      'Wayne must not appear in the ordinary ISOC controller rota');

    // Griffin is the only core SCE day controller on 8 December and it is the
    // final day of his five-day day block. Patrick is the primary Duty Ops
    // Manager that day. Wayne is not rostered as a controller; he can only
    // appear after a real absence and an approved cross-desk relief record.
    const wayneReliefDate = '2026-12-08';
    const griffinSceDay = initialSce.assignments.find(row =>
      row.staff_id === 'griffin' && row.date === wayneReliefDate && row.shift_code === 'DC');
    assert.ok(griffinSceDay, 'fixture requires Griffin as the core SCE day controller on 8 December');
    const primaryManagerDec8 = rotaRows.find(row => row.duty_date === wayneReliefDate);
    assert.equal(primaryManagerDec8?.manager_staff_id, 'patrick');

    const noShortageWayneRequest = await fetch(baseUrl + '/api/workforce/relief-assignments', {
      method: 'POST',
      headers: { cookie: hildaCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id: 'wayne', duty_date: wayneReliefDate, target_department_id: 'SCE',
        shift_code: 'DC', display_code: 'DC',
        reason: 'Check that Technical Assistant relief is blocked while SCE is fully covered',
      }),
    });
    assert.equal(noShortageWayneRequest.status, 409, await noShortageWayneRequest.clone().text());
    assert.match((await noShortageWayneRequest.json()).error, /already meets its minimum/i);

    // Approved leave on the last day of Griffin's block is followed by five
    // full recovery days; the schedule must not pull him back in on 9–13 Dec.
    const griffinAbsence = await fetch(baseUrl + '/api/leave', {
      method: 'POST',
      headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id: 'griffin', date: wayneReliefDate, status: 'approved', leave_type: 'SL',
      }),
    });
    assert.equal(griffinAbsence.status, 201, await griffinAbsence.clone().text());

    const wayneReliefRequest = await fetch(baseUrl + '/api/workforce/relief-assignments', {
      method: 'POST',
      headers: { cookie: hildaCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id: 'wayne', duty_date: wayneReliefDate, target_department_id: 'SCE',
        shift_code: 'DC', display_code: 'DC',
        reason: 'Griffin absent; Technical Assistant cross-relieves verified SCE day shortage',
      }),
    });
    assert.equal(wayneReliefRequest.status, 201, await wayneReliefRequest.clone().text());
    const wayneReliefRecord = await wayneReliefRequest.json();
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',
      "UPDATE workforce_relief_assignments SET status='approved',reviewed_by=requested_by,reviewed_at=CURRENT_TIMESTAMP WHERE id='" + wayneReliefRecord.id + "';"
    ], persistDir), /Relief approval requires a different/i);
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',
      "UPDATE workforce_relief_assignments SET status='approved',reviewed_by='mercy',reviewed_at=CURRENT_TIMESTAMP WHERE id='" + wayneReliefRecord.id + "';"
    ], persistDir), /active reviewer with exceptions\.approve/i);

    const selfApproval = await fetch(baseUrl + '/api/workforce/relief-assignments/' + wayneReliefRecord.id, {
      method: 'PATCH',
      headers: { cookie: hildaCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(selfApproval.status, 403);
    const wrongDisplay = "UPDATE workforce_relief_assignments SET display_code='FSA' WHERE id='" + wayneReliefRecord.id + "';";
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',wrongDisplay],persistDir),
      /FSA display is restricted to an authorised Field Supervisor/i);
    const wrongTargetCode = "UPDATE workforce_relief_assignments SET shift_code='D',display_code='D' WHERE id='" + wayneReliefRecord.id + "';";
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',wrongTargetCode],persistDir),
      /Relief shift code does not belong to the receiving desk/i);
    const wrongDate = "UPDATE workforce_relief_assignments SET duty_date='2027-01-01' WHERE id='" + wayneReliefRecord.id + "';";
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',wrongDate],persistDir),
      /Generate the receiving desk roster before requesting relief/i);

    const approveWayne = await fetch(baseUrl + '/api/workforce/relief-assignments/' + wayneReliefRecord.id, {
      method: 'PATCH',
      headers: { cookie: griffinCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(approveWayne.status, 200, await approveWayne.clone().text());

    const sceWithWayneRelief = await generateDepartment('SCE');
    const wayneTargetRow = sceWithWayneRelief.assignments.find(row =>
      row.staff_id === 'wayne' && row.date === wayneReliefDate && row.shift_code === 'DC'
      && row.coverage_department_id === 'SCE' && row.coverage_shift_code === 'DC'
      && row.assignment_source === 'relief' && row.role === 'technical_assistant');
    assert.ok(wayneTargetRow,
      'Wayne appears on SCE only as the approved Technical Assistant cross-desk reliever');
    const sCEdayRows = sceWithWayneRelief.assignments.filter(row =>
      row.date === wayneReliefDate && row.coverage_department_id === 'SCE'
      && (row.coverage_shift_code || row.shift_code) === 'DC'
      && !['O','L','PL','ML','SL'].includes(row.shift_code));
    assert.equal(sCEdayRows.length, 2,
      'Patrick remains primary and Wayne fills exactly the absent core day position');

    const isocWithWayneRelief = await generateDepartment('ISOC');
    const wayneHomeRow = isocWithWayneRelief.assignments.find(row =>
      row.staff_id === 'wayne' && row.date === wayneReliefDate && row.coverage_department_id === 'SCE'
      && row.coverage_shift_code === 'DC' && row.assignment_source === 'relief');
    assert.ok(wayneHomeRow,
      'Wayne’s home-department roster records that he was deployed to SCE');

    const wayneRosterResponse = await fetch(baseUrl + '/api/workforce/my-roster?month=2026-12', {
      headers: { cookie: wayneCookie },
    });
    assert.equal(wayneRosterResponse.status, 200, await wayneRosterResponse.clone().text());
    const wayneRoster = await wayneRosterResponse.json();
    assert.equal(wayneRoster.my_shifts[wayneReliefDate], 'DC');
    assert.equal(wayneRoster.my_shift_details[wayneReliefDate].coverage_department_id, 'SCE',
      "Wayne's own roster shows the approved SCE cross-desk deployment");
    // Clinton's approved FSA assignment must be visible in his own staff scope.
    const clintonCookie = await enrollAccount('clinton-juma', '624813', enrollmentCodes['clinton-juma']);
    const clintonEmptyRoster = await fetch(baseUrl + '/api/workforce/my-roster?month=2026-12', { headers: { cookie: clintonCookie } });
    assert.equal(clintonEmptyRoster.status, 200);
    assert.deepEqual((await clintonEmptyRoster.json()).my_shifts, {});
    const unassignedReliefOnlySchedule = await fetch(baseUrl + '/api/schedules/' + initialSce.id + '/mine', {
      headers: { cookie: clintonCookie },
    });
    assert.equal(unassignedReliefOnlySchedule.status, 404,
      'a relief-only qualification alone must not unlock another desk’s roster view');
    const requestRelief = (cookie, staff_id, duty_date, {
      target_department_id = 'ISOC', shift_code = 'D', display_code = shift_code,
    } = {}) => fetch(baseUrl + '/api/workforce/relief-assignments', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id, duty_date, target_department_id, shift_code, display_code,
        reason: 'An unexpected absence has reduced the receiving desk below its required minimum',
      }),
    });
    const clintonDate = [...new Set(isocWithWayneRelief.assignments
      .filter(row => row.department_id === 'ISOC' && row.shift_code === 'D' && row.date !== wayneReliefDate)
      .map(row => row.date))][0];
    assert.ok(clintonDate, 'fixture needs a second ISOC day shift');
    const absentClintonDateWorker = isocWithWayneRelief.assignments.find(row =>
      row.date === clintonDate && row.shift_code === 'D' && row.staff_id !== 'clinton-juma');
    assert.ok(absentClintonDateWorker, 'fixture needs an ISOC day worker for the Field Supervisor shortage scenario');
    const clintonDateLeave = await fetch(baseUrl + '/api/leave', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ staff_id: absentClintonDateWorker.staff_id, date: clintonDate, status: 'approved', leave_type: 'SL' }),
    });
    assert.equal(clintonDateLeave.status, 201, await clintonDateLeave.clone().text());
    const clintonRequest = await requestRelief(hildaCookie, 'clinton-juma', clintonDate, {
      target_department_id: 'ISOC', shift_code: 'D', display_code: 'FSA',
    });
    assert.equal(clintonRequest.status, 201, await clintonRequest.clone().text());
    const clintonRelief = await clintonRequest.json();
    const clintonApproved = await fetch(baseUrl + '/api/workforce/relief-assignments/' + clintonRelief.id, {
      method: 'PATCH', headers: { cookie: griffinCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(clintonApproved.status, 200, await clintonApproved.clone().text());
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',
      "UPDATE workforce_relief_assignments SET display_code='D' WHERE id='" + clintonRelief.id + "';"
    ], persistDir), /Field Supervisor deployments must use the FSA display code/i);
    const isocWithFsa = await generateDepartment('ISOC');
    const fsaRow = isocWithFsa.assignments.find(row => row.staff_id === 'clinton-juma' && row.date === clintonDate);
    assert.equal(fsaRow?.shift_code, 'FSA');
    assert.equal(fsaRow?.coverage_department_id, 'ISOC');
    assert.equal(fsaRow?.coverage_shift_code, 'D');
    const lockedFsaEdit = await fetch(baseUrl + '/api/schedules/' + isocWithFsa.id + '/assignment', {
      method: 'PATCH', headers: { cookie: griffinCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ staff_id: 'clinton-juma', date: clintonDate, shift_code: 'O' }),
    });
    assert.equal(lockedFsaEdit.status, 409, await lockedFsaEdit.clone().text());
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',
      "UPDATE shift_assignments SET shift_code='O' WHERE schedule_id='" + isocWithFsa.id +
      "' AND staff_id='clinton-juma' AND date='" + clintonDate + "';"
    ], persistDir), /Locked workforce assignments cannot be edited|Cross-desk roster metadata requires a matching approved relief allocation/i);
    const clintonPersonal = await fetch(baseUrl + '/api/workforce/my-roster?month=2026-12', { headers: { cookie: clintonCookie } });
    assert.equal(clintonPersonal.status, 200);
    const clintonData = await clintonPersonal.json();
    assert.equal(clintonData.my_shifts[clintonDate], 'FSA');
    assert.equal(clintonData.my_shift_details[clintonDate].coverage_department_id, 'ISOC');
    assert.equal(clintonData.my_shift_details[clintonDate].coverage_shift_code, 'D');

    // The same Field Supervisor can also relieve SCE/SCM on night duty.
    const sceNightDate = [...new Set(sceWithWayneRelief.assignments
      .filter(row => row.department_id === 'SCE' && row.shift_code === 'NC')
      .map(row => row.date))]
      .find(date => Math.abs(Date.parse(date + 'T00:00:00Z') - Date.parse(clintonDate + 'T00:00:00Z')) > 2 * 86400000);
    assert.ok(sceNightDate, 'fixture needs a second SCE night shift outside the first FSA deployment window');
    const absentSceNightWorker = sceWithWayneRelief.assignments.find(row =>
      row.date === sceNightDate && row.shift_code === 'NC' && row.department_id === 'SCE');
    assert.ok(absentSceNightWorker, 'fixture needs the actual SCE night controller who is absent');
    const sceNightLeave = await fetch(baseUrl + '/api/leave', {
      method: 'POST',
      headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id: absentSceNightWorker.staff_id, date: sceNightDate,
        status: 'approved', leave_type: 'SL',
      }),
    });
    assert.equal(sceNightLeave.status, 201, await sceNightLeave.clone().text());
    const sceNightRequest = await requestRelief(hildaCookie, 'clinton-juma', sceNightDate, {
      target_department_id: 'SCE', shift_code: 'NC', display_code: 'FSA',
    });
    assert.equal(sceNightRequest.status, 201, await sceNightRequest.clone().text());
    const sceNightRelief = await sceNightRequest.json();
    const sceNightApproval = await fetch(baseUrl + '/api/workforce/relief-assignments/' + sceNightRelief.id, {
      method: 'PATCH', headers: { cookie: griffinCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(sceNightApproval.status, 200, await sceNightApproval.clone().text());
    const sceWithFsa = await generateDepartment('SCE');
    const fsaNightRow = sceWithFsa.assignments.find(row => row.staff_id === 'clinton-juma' && row.date === sceNightDate);
    assert.equal(fsaNightRow?.shift_code, 'FSA');
    assert.equal(fsaNightRow?.coverage_department_id, 'SCE');
    assert.equal(fsaNightRow?.coverage_shift_code, 'NC');
    const clintonUpdatedPersonal = await fetch(baseUrl + '/api/workforce/my-roster?month=2026-12', { headers: { cookie: clintonCookie } });
    const clintonUpdatedData = await clintonUpdatedPersonal.json();
    assert.equal(clintonUpdatedData.my_shifts[sceNightDate], 'FSA');
    assert.equal(clintonUpdatedData.my_shift_details[sceNightDate].coverage_department_id, 'SCE');
    assert.equal(clintonUpdatedData.my_shift_details[sceNightDate].coverage_shift_code, 'NC');
    const assignedSceMine = await fetch(baseUrl + '/api/schedules/' + sceWithFsa.id + '/mine', { headers: { cookie: clintonCookie } });
    assert.equal(assignedSceMine.status, 200, await assignedSceMine.clone().text());
    assert.equal((await assignedSceMine.json()).my_shifts[sceNightDate], 'FSA');

    // Mercy Wanyoike records typed leave and training for Mercy Dorice.
    const doriceCookie = await enrollAccount('mercy-dorice', '624814', enrollmentCodes['mercy-dorice']);
    const doriceOffDates = isocWithFsa.assignments
      .filter(row => row.staff_id === 'mercy-dorice' && row.shift_code === 'O')
      .map(row => row.date);
    assert.ok(doriceOffDates.length >= 4, 'Mercy Dorice must have four available days for distinct leave and training states');
    const paternityDate = doriceOffDates[0];
    const maternityDate = doriceOffDates.find(date => date !== paternityDate);
    const sickDate = doriceOffDates.find(date => date !== paternityDate && date !== maternityDate);
    const trainingDate = doriceOffDates.find(date => date !== paternityDate && date !== maternityDate && date !== sickDate);
    const typedLeave = await fetch(baseUrl + '/api/leave', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ staff_id: 'mercy-dorice', date: paternityDate, status: 'approved', leave_type: 'PL' }),
    });
    assert.equal(typedLeave.status, 201, await typedLeave.clone().text());
    const maternityLeave = await fetch(baseUrl + '/api/leave', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ staff_id: 'mercy-dorice', date: maternityDate, status: 'approved', leave_type: 'ML' }),
    });
    assert.equal(maternityLeave.status, 201, await maternityLeave.clone().text());
    const sickLeave = await fetch(baseUrl + '/api/leave', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ staff_id: 'mercy-dorice', date: sickDate, status: 'approved', leave_type: 'SL' }),
    });
    assert.equal(sickLeave.status, 201, await sickLeave.clone().text());
    const trainee = await fetch(baseUrl + '/api/workforce/staff-markers', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ staff_id: 'mercy-dorice', date: trainingDate, marker_code: 'T', reason: 'New ISOC controller induction with assigned supervisor' }),
    });
    assert.equal(trainee.status, 409, await trainee.clone().text());
    assert.match((await trainee.json()).error, /consecutive full days off|day and night assignments/i,
      'a training day must not consume a protected recovery day or create day-to-night adjacency');

    const persistedDoriceLeave = await fetch(baseUrl + '/api/leave?staff_id=mercy-dorice&month=2026-12', {
      headers: { cookie: griffinCookie },
    });
    assert.equal(persistedDoriceLeave.status, 200);
    const persistedDoriceRows = await persistedDoriceLeave.json();
    for (const [date,type] of [[paternityDate,'PL'],[maternityDate,'ML'],[sickDate,'SL']]) {
      assert.ok(persistedDoriceRows.some(row =>
        row.date === date && row.status === 'approved' && row.leave_type === type),
      'the typed absence must be persisted before roster regeneration');
    }
    const regeneratedIsoc = await generateDepartment('ISOC');
    assert.equal(regeneratedIsoc.assignments.find(row => row.staff_id === 'mercy-dorice' && row.date === paternityDate)?.shift_code, 'PL');
    assert.equal(regeneratedIsoc.assignments.find(row => row.staff_id === 'mercy-dorice' && row.date === maternityDate)?.shift_code, 'ML');
    assert.equal(regeneratedIsoc.assignments.find(row => row.staff_id === 'mercy-dorice' && row.date === sickDate)?.shift_code, 'SL');
    assert.equal(regeneratedIsoc.assignments.find(row => row.staff_id === 'mercy-dorice' && row.date === trainingDate)?.shift_code, 'O',
      'the fourth recovery day remains off because training on it was correctly rejected');
    const doricePersonal = await fetch(baseUrl + '/api/workforce/my-roster?month=2026-12', { headers: { cookie: doriceCookie } });
    assert.equal(doricePersonal.status, 200);
    const doriceData = await doricePersonal.json();
    assert.equal(doriceData.my_shifts[paternityDate], 'PL');
    assert.equal(doriceData.my_shifts[maternityDate], 'ML');
    assert.equal(doriceData.my_shifts[sickDate], 'SL');
    assert.equal(doriceData.my_shifts[trainingDate], 'O');

    const doriceWorkDate = regeneratedIsoc.assignments.find(row =>
      row.staff_id === 'mercy-dorice' && ['D','N'].includes(row.shift_code))?.date;
    assert.ok(doriceWorkDate, 'fixture needs a scheduled Mercy Dorice work day for trigger-update regression');
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',
      "INSERT INTO workforce_staff_markers (id,staff_id,date,marker_code,reason,status,created_by) VALUES " +
      "('trigger-training-update','mercy-dorice','" + doriceWorkDate + "','T','Cancelled training row for update trigger test','cancelled','griffin'); " +
      "UPDATE workforce_staff_markers SET status='approved' WHERE id='trigger-training-update';"
    ], persistDir), /Training conflicts with an existing rostered assignment/i);

    const reliefLeaveConflict = await fetch(baseUrl + '/api/leave', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ staff_id: 'clinton-juma', date: clintonDate, status: 'approved', leave_type: 'SL' }),
    });
    assert.equal(reliefLeaveConflict.status, 409);

    // Direct D1 writes must also respect the mutual-exclusion rules. These
    // bypass Worker pre-checks deliberately to verify the database triggers.
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',
      "INSERT INTO leave_requests (id,staff_id,date,status,leave_type) VALUES " +
      "('trigger-leave-relief','clinton-juma','" + clintonDate + "','approved','SL');"
    ], persistDir), /Leave conflicts with a pending or approved relief deployment/i);
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',
      "INSERT INTO workforce_staff_markers (id,staff_id,date,marker_code,reason,status,created_by) VALUES " +
      "('trigger-training-relief','clinton-juma','" + clintonDate + "','T','Conflict test for direct D1 write','approved','griffin');"
    ], persistDir), /Training conflicts with a pending or approved relief deployment/i);
    const trainingGuardDate = '2027-01-02';
    wrangler(['d1','execute',database,'--local','--command',
      "INSERT INTO workforce_staff_markers (id,staff_id,date,marker_code,reason,status,created_by) VALUES " +
      "('trigger-approved-training','mercy-dorice','" + trainingGuardDate + "','T','Approved future training for leave trigger test','approved','griffin');"
    ], persistDir);
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',
      "INSERT INTO leave_requests (id,staff_id,date,status,leave_type) VALUES " +
      "('trigger-leave-training','mercy-dorice','" + trainingGuardDate + "','approved','SL');"
    ], persistDir), /Leave conflicts with an approved trainee assignment/i);
    const visibleRelief = await fetch(baseUrl + '/api/workforce/relief-assignments?month=2026-12', { headers: { cookie: hildaCookie } });
    assert.equal(visibleRelief.status, 200);
    const reliefItems = await visibleRelief.json();
    assert.ok(reliefItems.some(row => row.id === patrickReliefRecord.id && row.status === 'approved'));
    assert.ok(reliefItems.some(row => row.id === clintonRelief.id && row.status === 'approved'));
    assert.ok(reliefItems.some(row => row.id === sceNightRelief.id && row.status === 'approved'));

    // HR assigns an effective-dated, anchored cycle. Re-generation must
    // preserve the sequence rather than let the fairness optimiser reshuffle it.
    const rotationResponse = await fetch(baseUrl + '/api/workforce/rotation-patterns', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id: 'cate', department_id: 'ISOC',
        effective_from: '2026-12-03', anchor_date: '2026-12-03',
        cycle_codes: ['D','D','D','D','O','O','O','O','N','N','N','N','O','O','O','O'],
      }),
    });
    assert.equal(rotationResponse.status, 201, await rotationResponse.clone().text());
    const rotationList = await fetch(baseUrl + '/api/workforce/rotation-patterns?month=2026-12', { headers: { cookie: mercyCookie } });
    assert.equal(rotationList.status, 200);
    assert.ok((await rotationList.json()).some(pattern => pattern.staff_id === 'cate'
      && pattern.department_id === 'ISOC'
      && pattern.cycle_codes.join(',') === 'D,D,D,D,O,O,O,O,N,N,N,N,O,O,O,O'));
    const rotatedIsoc = await generateDepartment('ISOC');
    const cateAssignments = new Map(rotatedIsoc.assignments.filter(row => row.staff_id === 'cate').map(row => [row.date,row.shift_code]));
    const cateCycle = ['D','D','D','D','O','O','O','O','N','N','N','N','O','O','O','O'];
    for (let day = 3; day <= 18; day++) {
      const date = '2026-12-' + String(day).padStart(2,'0');
      assert.equal(cateAssignments.get(date), cateCycle[(day-3)%cateCycle.length], 'Cate rotation day ' + date);
    }
    // The custom HR cycle is a December-only fixture. Close its effective
    // window after verifying the December anchor so it cannot distort the
    // independent February staffing-floor regression below.
    wrangler(['d1','execute',database,'--local','--command',
      "UPDATE workforce_rotation_patterns SET effective_to='2026-12-31' " +
      "WHERE staff_id='cate' AND department_id='ISOC' AND effective_from='2026-12-03' AND effective_to IS NULL;"
    ], persistDir);
    const februaryRotationList = await fetch(baseUrl + '/api/workforce/rotation-patterns?month=2027-02', {
      headers: { cookie: mercyCookie },
    });
    assert.equal(februaryRotationList.status, 200);
    assert.ok(!(await februaryRotationList.json()).some(pattern => pattern.staff_id === 'cate'),
      'the December-only Cate fixture must not affect February staffing');

    // Cross-desk relief eligibility for new SCE hires is granted only
    // after HR confirms their effective-dated home-team qualification.
    const newHire = await fetch(baseUrl + '/api/hr/staff', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'New SCE Controller', department_id: 'SCE' }),
    });
    assert.equal(newHire.status, 201, await newHire.clone().text());
    const newHireData = await newHire.json();
    assert.equal(newHireData.id, 'new-sce-controller', 'staff names should become readable, hyphenated stable ids');
    const malformedEffectiveDate = await fetch(baseUrl + '/api/workforce/qualifications', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id: newHireData.id, department_id: 'ISOC',
        can_day: 1, can_night: 0, effective_from: '2026-12-1',
        approval_note: 'Reject malformed calendar date',
      }),
    });
    assert.equal(malformedEffectiveDate.status, 400, await malformedEffectiveDate.clone().text());
    const prematureCrossQualification = await fetch(baseUrl + '/api/workforce/qualifications', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id: newHireData.id, department_id: 'ISOC',
        can_day: 1, can_night: 0, effective_from: '2026-12-01',
        approval_note: 'Attempted relief qualification before home desk verification',
      }),
    });
    assert.equal(prematureCrossQualification.status, 409);
    const verifiedHomeQualification = await fetch(baseUrl + '/api/workforce/qualifications', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id: newHireData.id, department_id: 'SCE',
        can_day: 1, can_night: 0, effective_from: '2026-12-01',
        approval_note: 'Verified SCE/SCM induction and day-shift competency',
      }),
    });
    assert.equal(verifiedHomeQualification.status, 201, await verifiedHomeQualification.clone().text());
    const newHireQualifications = await fetch(baseUrl + '/api/workforce/qualifications', { headers: { cookie: mercyCookie } });
    const qualificationRows = await newHireQualifications.json();
    assert.ok(qualificationRows.some(row => row.staff_id === newHireData.id && row.department_id === 'SCE' && row.relief_only === 0));
    assert.ok(qualificationRows.some(row => row.staff_id === newHireData.id && row.department_id === 'ISOC' && row.relief_only === 1));

    // Non-negotiable coverage floors: generate and publish a complete future
    // roster, then prove the API and D1 independently reject an under-filled one.
    const generateForMonth = async (month, department_id) => {
      const response = await fetch(baseUrl + '/api/schedules/generate', {
        method: 'POST', headers: { cookie: griffinCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ month, department_id }),
      });
      assert.equal(response.status, 201, await response.clone().text());
      return response.json();
    };
    const futureIsoc = await generateForMonth('2027-02', 'ISOC');
    assert.deepEqual(futureIsoc.coverage_shortfalls, [],
      'ISOC must have at least 3 day and 3 night independent staff on every date');
    const futureIsocSchedule = await fetch(baseUrl + '/api/schedules/' + futureIsoc.schedule_id, {
      headers: { cookie: griffinCookie },
    });
    assert.equal(futureIsocSchedule.status, 200);
    const futureIsocRoster = await futureIsocSchedule.json();
    const futureIsocPublish = await fetch(baseUrl + '/api/schedules/' + futureIsoc.schedule_id + '/publish', {
      method: 'POST', headers: { cookie: griffinCookie },
    });
    assert.equal(futureIsocPublish.status, 200, await futureIsocPublish.clone().text());
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',
      "INSERT INTO schedules (id,month,generated_at,status,notes,department_id) " +
      "VALUES ('bypass-published-insert','2027-04','2027-04-01T00:00:00.000Z','published','bypass','ISOC');"
    ], persistDir), /Create schedules as drafts/i);
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',
      "INSERT INTO shift_assignments (id,schedule_id,staff_id,date,shift_code,is_manual_override) " +
      "VALUES ('bypass-published-assignment','" + futureIsoc.schedule_id + "','" + newHireData.id +
      "','2027-02-28','D',0);"
    ], persistDir), /Published schedules are immutable/i);

    const futureSce = await generateForMonth('2027-02', 'SCE');
    assert.deepEqual(futureSce.coverage_shortfalls, [],
      'SCE must have at least 2 day and 1 night independent staff on every date');
    const futureScePublish = await fetch(baseUrl + '/api/schedules/' + futureSce.schedule_id + '/publish', {
      method: 'POST', headers: { cookie: griffinCookie },
    });
    assert.equal(futureScePublish.status, 200, await futureScePublish.clone().text());

    // Record a genuine absence on one independent SCE day controller in a
    // separate draft. Immutable rotation rows are not edited to manufacture a gap.
    // Publishing must fail with a precise date/shift deficit, and raw D1 cannot bypass it.
    const underfilledSce = await generateForMonth('2027-03', 'SCE');
    assert.deepEqual(underfilledSce.coverage_shortfalls, []);
    const underfilledSceDetailsResponse = await fetch(baseUrl + '/api/schedules/' + underfilledSce.schedule_id, {
      headers: { cookie: griffinCookie },
    });
    assert.equal(underfilledSceDetailsResponse.status, 200);
    const underfilledSceDetails = await underfilledSceDetailsResponse.json();
    const absentSceDayController = underfilledSceDetails.assignments.find(row =>
      row.date === '2027-03-01' && row.shift_code === 'DC' && row.role !== 'duty_ops_manager'
        && row.department_id === 'SCE');
    assert.ok(absentSceDayController, 'fixture needs an independent SCE day controller on 2027-03-01');
    const approvedSceAbsence = await fetch(baseUrl + '/api/leave', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id: absentSceDayController.staff_id,
        date: '2027-03-01',
        status: 'approved',
        leave_type: 'SL',
      }),
    });
    assert.equal(approvedSceAbsence.status, 201, await approvedSceAbsence.clone().text());
    const blockedPublish = await fetch(baseUrl + '/api/schedules/' + underfilledSce.schedule_id + '/publish', {
      method: 'POST', headers: { cookie: griffinCookie },
    });
    assert.equal(blockedPublish.status, 409, await blockedPublish.clone().text());
    const blockedPayload = await blockedPublish.json();
    assert.ok(blockedPayload.coverage_shortfalls.some(item =>
      item.date === '2027-03-01' && item.shift_type === 'day' && item.covered === 1 && item.minimum === 2));
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',
      "UPDATE schedules SET status='published' WHERE id='" + underfilledSce.schedule_id + "';"
    ], persistDir), /minimum staffing coverage is not met/i);

    // Floors are immutable at the database boundary, not just in the UI/API.
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',
      "UPDATE departments SET day_min=2 WHERE id='ISOC';"
    ], persistDir), /minimum staffing floors cannot be lowered/i);
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',
      "UPDATE departments SET night_min=0 WHERE id='SCE';"
    ], persistDir), /minimum staffing floors cannot be lowered/i);

    // Approved leave cannot silently remove a controller from a published
    // shift and make that date under-covered. Use Joan's final day in her
    // 2–5 February day block so the pending absence is followed by her full
    // six-day rest block before the next night cycle. Pending leave may be
    // planned, but cannot be approved until replacement coverage is published.
    const publishedDayAssignment = futureIsocRoster.assignments.find(row =>
      row.staff_id === 'joan' && row.department_id === 'ISOC'
        && row.shift_code === 'D' && row.date === '2027-02-05');
    assert.ok(publishedDayAssignment, 'fixture needs a published ISOC day assignment');
    const rejectedApprovedLeave = await fetch(baseUrl + '/api/leave', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id: publishedDayAssignment.staff_id,
        date: publishedDayAssignment.date,
        status: 'approved',
        leave_type: 'SL',
      }),
    });
    assert.equal(rejectedApprovedLeave.status, 409, await rejectedApprovedLeave.clone().text());
    assert.match((await rejectedApprovedLeave.json()).error, /published shift below/i);

    const plannedLeave = await fetch(baseUrl + '/api/leave', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id: publishedDayAssignment.staff_id,
        date: publishedDayAssignment.date,
        status: 'pending',
        leave_type: 'SL',
      }),
    });
    assert.equal(plannedLeave.status, 201, await plannedLeave.clone().text());

    // A fixed recovery rota is not silently broken to backfill another
    // controller's absence. With exactly three core ISOC day controllers,
    // Joan's pending leave leaves a real 2/3 shortage and publication is blocked.
    const pendingLeaveDraft = await generateForMonth('2027-02', 'ISOC');
    assert.ok(pendingLeaveDraft.coverage_shortfalls.some(item =>
      item.date === publishedDayAssignment.date && item.shift_type === 'day'
        && item.covered === 2 && item.minimum === 3),
    'the absence must reduce independent ISOC day coverage without borrowing a rest day');
    const pendingLeaveDraftRoster = await fetch(baseUrl + '/api/schedules/' + pendingLeaveDraft.schedule_id, {
      headers: { cookie: griffinCookie },
    });
    assert.equal(pendingLeaveDraftRoster.status, 200);
    const unrelievedRoster = await pendingLeaveDraftRoster.json();
    assert.equal(unrelievedRoster.assignments.find(row =>
      row.staff_id === publishedDayAssignment.staff_id && row.date === publishedDayAssignment.date)?.shift_code, 'SL',
    'pending leave must be represented as an absence in the draft roster');

    const blockedPendingLeavePublish = await fetch(baseUrl + '/api/schedules/' + pendingLeaveDraft.schedule_id + '/publish', {
      method: 'POST', headers: { cookie: griffinCookie },
    });
    assert.equal(blockedPendingLeavePublish.status, 409, await blockedPendingLeavePublish.clone().text());
    assert.ok((await blockedPendingLeavePublish.json()).coverage_shortfalls.some(item =>
      item.date === publishedDayAssignment.date && item.shift_type === 'day'
        && item.covered === 2 && item.minimum === 3));

    // A qualified Field Supervisor is used only as an explicitly approved
    // cross-desk reliever. Hilda requests; Griffin independently approves.
    const joanAbsenceReliefRequest = await requestRelief(
      hildaCookie, 'clinton-juma', publishedDayAssignment.date,
      { target_department_id: 'ISOC', shift_code: 'D', display_code: 'FSA' },
    );
    assert.equal(joanAbsenceReliefRequest.status, 201, await joanAbsenceReliefRequest.clone().text());
    const joanAbsenceRelief = await joanAbsenceReliefRequest.json();
    const joanAbsenceApproval = await fetch(baseUrl + '/api/workforce/relief-assignments/' + joanAbsenceRelief.id, {
      method: 'PATCH',
      headers: { cookie: griffinCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(joanAbsenceApproval.status, 200, await joanAbsenceApproval.clone().text());

    const coveredLeaveDraft = await generateForMonth('2027-02', 'ISOC');
    assert.deepEqual(coveredLeaveDraft.coverage_shortfalls, [],
      'approved FSA relief restores the ISOC day minimum without disturbing core rest blocks');
    const coveredLeaveDraftResponse = await fetch(baseUrl + '/api/schedules/' + coveredLeaveDraft.schedule_id, {
      headers: { cookie: griffinCookie },
    });
    assert.equal(coveredLeaveDraftResponse.status, 200);
    const plannedRoster = await coveredLeaveDraftResponse.json();
    assert.equal(plannedRoster.assignments.find(row =>
      row.staff_id === publishedDayAssignment.staff_id && row.date === publishedDayAssignment.date)?.shift_code, 'SL');
    const approvedFieldReliefRow = plannedRoster.assignments.find(row =>
      row.staff_id === 'clinton-juma' && row.date === publishedDayAssignment.date
        && row.shift_code === 'FSA' && row.coverage_department_id === 'ISOC'
        && row.coverage_shift_code === 'D' && row.assignment_source === 'field_supervisor');
    assert.ok(approvedFieldReliefRow,
      'the gap must be closed by the specific approved Field Supervisor relief record');

    const pendingLeavePublish = await fetch(baseUrl + '/api/schedules/' + coveredLeaveDraft.schedule_id + '/publish', {
      method: 'POST', headers: { cookie: griffinCookie },
    });
    assert.equal(pendingLeavePublish.status, 200, await pendingLeavePublish.clone().text());

    const approvedLeave = await fetch(baseUrl + '/api/leave', {
      method: 'POST', headers: { cookie: mercyCookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        staff_id: publishedDayAssignment.staff_id,
        date: publishedDayAssignment.date,
        status: 'approved',
        leave_type: 'SL',
      }),
    });
    assert.equal(approvedLeave.status, 201, await approvedLeave.clone().text());

    const protectedDayAssignment = plannedRoster.assignments.find(row =>
      row.date === publishedDayAssignment.date && row.shift_code === 'D'
      && row.staff_id !== publishedDayAssignment.staff_id);
    assert.ok(protectedDayAssignment, 'the replacement roster must retain independent day controllers');
    assert.throws(() => wrangler(['d1','execute',database,'--local','--command',
      "UPDATE staff SET active=0 WHERE id='" + protectedDayAssignment.staff_id + "';"
    ], persistDir), /Deactivation would reduce a published shift below its mandatory staffing minimum/i);
    const deniedDeactivation = await fetch(baseUrl + '/api/staff/' + protectedDayAssignment.staff_id, {
      method: 'DELETE', headers: { cookie: griffinCookie },
    });
    assert.equal(deniedDeactivation.status, 409, await deniedDeactivation.clone().text());
    assert.match((await deniedDeactivation.json()).error, /published roster/i);

  } finally {
    if (worker) {
      // Wrangler's npx shim launches workerd/esbuild descendants. Kill the
      // whole process group so a failed assertion cannot leave CI hanging.
      try {
        if (process.platform !== 'win32') process.kill(-worker.pid, 'SIGTERM');
        else worker.kill('SIGTERM');
      } catch {
        worker.kill('SIGTERM');
      }
      await new Promise(resolve => {
        if (worker.exitCode !== null) return resolve();
        const timer = setTimeout(resolve, 3_000);
        worker.once('exit', () => { clearTimeout(timer); resolve(); });
      });
    }
    await rm(persistDir, { recursive: true, force: true });
  }
});
