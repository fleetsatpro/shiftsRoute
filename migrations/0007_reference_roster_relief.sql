-- 0007_reference_roster_relief.sql
-- Explicit shift semantics, effective cross-team relief controls and fixed markers.
-- Existing schedules and credentials are preserved; no PINs or enrollment codes are created.

ALTER TABLE leave_requests ADD COLUMN leave_type TEXT NOT NULL DEFAULT 'L'
  CHECK (leave_type IN ('L','PL','ML','SL'));
ALTER TABLE staff_department_qualifications ADD COLUMN relief_only INTEGER NOT NULL DEFAULT 0
  CHECK (relief_only IN (0,1));
ALTER TABLE shift_assignments ADD COLUMN coverage_department_id TEXT REFERENCES departments(id);
ALTER TABLE shift_assignments ADD COLUMN coverage_shift_code TEXT;
ALTER TABLE staff ADD COLUMN employment_end_date TEXT;

CREATE TABLE IF NOT EXISTS shift_code_catalog (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('day','night','rest','leave','training','relief')),
  counts_as_work INTEGER NOT NULL CHECK (counts_as_work IN (0,1)),
  counts_as_leave INTEGER NOT NULL CHECK (counts_as_leave IN (0,1)),
  counts_toward_coverage INTEGER NOT NULL CHECK (counts_toward_coverage IN (0,1))
);
INSERT OR REPLACE INTO shift_code_catalog
  (code,label,category,counts_as_work,counts_as_leave,counts_toward_coverage) VALUES
  ('D','ISOC Day','day',1,0,1),
  ('N','ISOC Night','night',1,0,1),
  ('DC','SCE/SCM Day','day',1,0,1),
  ('NC','SCE/SCM Night','night',1,0,1),
  ('O','Off','rest',0,0,0),
  ('L','Leave (legacy/general)','leave',0,1,0),
  ('PL','Paternity Leave','leave',0,1,0),
  ('ML','Maternity Leave','leave',0,1,0),
  ('SL','Sick Leave','leave',0,1,0),
  ('T','Trainee','training',1,0,0),
  ('FSA','Field Supervisor Assignment','relief',1,0,0);

CREATE TABLE IF NOT EXISTS workforce_staff_designations (
  staff_id TEXT PRIMARY KEY REFERENCES staff(id),
  designation TEXT NOT NULL,
  relief_capable INTEGER NOT NULL DEFAULT 0 CHECK (relief_capable IN (0,1)),
  updated_by TEXT REFERENCES staff(id),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS workforce_staff_markers (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  date TEXT NOT NULL,
  marker_code TEXT NOT NULL CHECK (marker_code IN ('T')),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved','cancelled')),
  created_by TEXT NOT NULL REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(staff_id,date)
);
CREATE INDEX IF NOT EXISTS idx_staff_markers_date_status
  ON workforce_staff_markers(date,status);

CREATE TABLE IF NOT EXISTS workforce_relief_assignments (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  duty_date TEXT NOT NULL,
  target_department_id TEXT NOT NULL REFERENCES departments(id),
  shift_code TEXT NOT NULL CHECK (shift_code IN ('D','N','DC','NC')),
  display_code TEXT NOT NULL CHECK (display_code IN ('D','N','DC','NC','FSA')),
  reason TEXT NOT NULL,
  shortage_count_at_request INTEGER,
  minimum_required INTEGER,
  shortage_confirmed_at TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  requested_by TEXT NOT NULL REFERENCES staff(id),
  reviewed_by TEXT REFERENCES staff(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (display_code = shift_code OR display_code = 'FSA'),
  CHECK (length(trim(reason)) >= 12)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_active_relief_staff_date
  ON workforce_relief_assignments(staff_id,duty_date)
  WHERE status IN ('pending','approved');
CREATE INDEX IF NOT EXISTS idx_relief_target_date_status
  ON workforce_relief_assignments(target_department_id,duty_date,status);

-- Distinct employee identity: Mercy Dorice is operational; Mercy Wanyoike remains HR.
INSERT OR IGNORE INTO staff (id,name,department_id,active,role,pin_set)
VALUES ('mercy-dorice','Mercy Dorice','ISOC',1,'staff',0);
INSERT OR IGNORE INTO staff_shift_policies
  (staff_id,night_mode,max_consecutive_days,min_rest_hours,effective_from)
VALUES ('mercy-dorice','allowed',5,11,'2026-11-27');
INSERT OR IGNORE INTO staff_department_qualifications
  (staff_id,department_id,can_day,can_night,priority,effective_from,approval_note)
VALUES ('mercy-dorice','ISOC',1,1,100,'2026-11-27','Operational ISOC onboarding qualification');

-- Cross-qualified ISOC controllers can support SCE/SCM only through an explicit,
-- independently approved, date-specific relief allocation.
INSERT OR IGNORE INTO staff_department_qualifications
  (staff_id,department_id,can_day,can_night,priority,effective_from,approval_note,relief_only)
SELECT id,'SCE',1,1,900,'2026-11-27',
       'Cross-qualified SCE/SCM relief; approval required for each deployment',1
FROM staff WHERE id IN ('joan','benson','mercy-dorice');
UPDATE staff_department_qualifications SET relief_only=1
WHERE staff_id IN ('joan','benson','wayne') AND department_id='SCE' AND effective_to IS NULL;

-- Every active SCE member is qualified for ISOC relief, but never part of the
-- routine ISOC allocation pool. This applies to future SCE members as they are
-- added through HR (the qualification workflow enforces the same policy).
INSERT OR IGNORE INTO staff_department_qualifications
  (staff_id,department_id,can_day,can_night,priority,effective_from,approval_note,relief_only)
SELECT id,'ISOC',1,1,950,'2026-11-27',
       'SCE-to-ISOC emergency relief only; Duty Ops approval and reason required',1
FROM staff WHERE active=1 AND department_id='SCE';

-- Preserve the Technical Assistant's emergency-only night restriction.
UPDATE staff_department_qualifications SET can_day=1,can_night=1,relief_only=1
WHERE staff_id='wayne' AND department_id='SCE' AND effective_to IS NULL;

-- Clinton Juma is the Field Supervisor and can relieve either operational desk
-- on day or night, but is never added to normal staffing demand.
INSERT OR IGNORE INTO staff (id,name,department_id,active,role,pin_set)
VALUES ('clinton-juma','Clinton Juma','ROC',1,'staff',0);
INSERT OR IGNORE INTO staff_shift_policies
  (staff_id,night_mode,max_consecutive_days,min_rest_hours,effective_from)
VALUES ('clinton-juma','allowed',5,11,'2026-11-27');
INSERT OR IGNORE INTO workforce_staff_designations(staff_id,designation,relief_capable)
VALUES ('clinton-juma','Field Supervisor',1);
INSERT OR IGNORE INTO staff_department_qualifications
  (staff_id,department_id,can_day,can_night,priority,effective_from,approval_note,relief_only)
VALUES
  ('clinton-juma','ISOC',1,1,1000,'2026-11-27','Field Supervisor; scheduled only as approved relief',1),
  ('clinton-juma','SCE',1,1,1000,'2026-11-27','Field Supervisor; scheduled only as approved relief',1);

-- David resigned at the end of November. Retain every historic roster entry;
-- exclude him from forward allocation and revoke any remaining sessions.
UPDATE staff SET active=0, employment_end_date='2026-11-30' WHERE id='david';
DELETE FROM sessions WHERE staff_id='david';

-- Explicitly show the two Mercy records as distinct identities in HR data.


-- Capacity triggers close the race between simultaneous relief requests.
-- One receiving-desk shortage can only be allocated up to the uncovered minimum.
CREATE TRIGGER IF NOT EXISTS trg_relief_shortage_capacity_insert
BEFORE INSERT ON workforce_relief_assignments
WHEN NEW.status IN ('pending','approved')
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM schedules sc
    WHERE sc.month = substr(NEW.duty_date,1,7)
      AND sc.department_id = NEW.target_department_id
  ) THEN RAISE(ABORT, 'Generate the receiving desk roster before requesting relief') END;

  SELECT CASE WHEN
    (
      SELECT COUNT(*) FROM shift_assignments sa
      WHERE sa.schedule_id = (
        SELECT sc.id FROM schedules sc
        WHERE sc.month = substr(NEW.duty_date,1,7)
          AND sc.department_id = NEW.target_department_id
        ORDER BY sc.generated_at DESC LIMIT 1
      )
      AND sa.date = NEW.duty_date
      AND sa.shift_code NOT IN ('O','L','PL','ML','SL')
      AND (
        (sa.coverage_department_id = NEW.target_department_id AND sa.coverage_shift_code = NEW.shift_code)
        OR (sa.coverage_department_id IS NULL AND sa.shift_code = NEW.shift_code)
      )
    )
    +
    (
      SELECT COUNT(*) FROM workforce_relief_assignments r
      WHERE r.target_department_id = NEW.target_department_id
        AND r.duty_date = NEW.duty_date
        AND r.shift_code = NEW.shift_code
        AND r.status IN ('pending','approved')
        AND NOT EXISTS (
          SELECT 1 FROM shift_assignments sa
          WHERE sa.schedule_id = (
            SELECT sc.id FROM schedules sc
            WHERE sc.month = substr(NEW.duty_date,1,7)
              AND sc.department_id = NEW.target_department_id
            ORDER BY sc.generated_at DESC LIMIT 1
          )
          AND sa.staff_id = r.staff_id AND sa.date = r.duty_date
          AND sa.coverage_department_id = r.target_department_id
          AND sa.coverage_shift_code = r.shift_code
        )
    )
    >= (
      SELECT CASE WHEN NEW.shift_code = d.day_code THEN d.day_min ELSE d.night_min END
      FROM departments d WHERE d.id = NEW.target_department_id
    )
    THEN RAISE(ABORT, 'No uncovered minimum remains for this relief request')
  END;
END;

CREATE TRIGGER IF NOT EXISTS trg_relief_shortage_capacity_update
BEFORE UPDATE OF status ON workforce_relief_assignments
WHEN NEW.status IN ('pending','approved') AND OLD.status NOT IN ('pending','approved')
BEGIN
  SELECT CASE WHEN
    (
      SELECT COUNT(*) FROM shift_assignments sa
      WHERE sa.schedule_id = (
        SELECT sc.id FROM schedules sc
        WHERE sc.month = substr(NEW.duty_date,1,7)
          AND sc.department_id = NEW.target_department_id
        ORDER BY sc.generated_at DESC LIMIT 1
      )
      AND sa.date = NEW.duty_date
      AND sa.shift_code NOT IN ('O','L','PL','ML','SL')
      AND (
        (sa.coverage_department_id = NEW.target_department_id AND sa.coverage_shift_code = NEW.shift_code)
        OR (sa.coverage_department_id IS NULL AND sa.shift_code = NEW.shift_code)
      )
    )
    +
    (
      SELECT COUNT(*) FROM workforce_relief_assignments r
      WHERE r.id <> OLD.id
        AND r.target_department_id = NEW.target_department_id
        AND r.duty_date = NEW.duty_date
        AND r.shift_code = NEW.shift_code
        AND r.status IN ('pending','approved')
        AND NOT EXISTS (
          SELECT 1 FROM shift_assignments sa
          WHERE sa.schedule_id = (
            SELECT sc.id FROM schedules sc
            WHERE sc.month = substr(NEW.duty_date,1,7)
              AND sc.department_id = NEW.target_department_id
            ORDER BY sc.generated_at DESC LIMIT 1
          )
          AND sa.staff_id = r.staff_id AND sa.date = r.duty_date
          AND sa.coverage_department_id = r.target_department_id
          AND sa.coverage_shift_code = r.shift_code
        )
    )
    >= (
      SELECT CASE WHEN NEW.shift_code = d.day_code THEN d.day_min ELSE d.night_min END
      FROM departments d WHERE d.id = NEW.target_department_id
    )
    THEN RAISE(ABORT, 'No uncovered minimum remains for this relief approval')
  END;
END;


-- Staff-specific, effective-dated rotation patterns. Codes are stored as a
-- weekly/rolling cycle and anchored to an explicit calendar date.
CREATE TABLE IF NOT EXISTS workforce_rotation_patterns (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  department_id TEXT NOT NULL REFERENCES departments(id),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  anchor_date TEXT NOT NULL,
  cycle_codes_json TEXT NOT NULL
    CHECK (json_valid(cycle_codes_json) AND json_type(cycle_codes_json) = 'array'
      AND json_array_length(cycle_codes_json) BETWEEN 1 AND 28),
  created_by TEXT NOT NULL REFERENCES staff(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  UNIQUE(staff_id, department_id, effective_from)
);
CREATE INDEX IF NOT EXISTS idx_rotation_patterns_effective
  ON workforce_rotation_patterns(department_id,staff_id,effective_from,effective_to);
ALTER TABLE shift_assignments ADD COLUMN assignment_source TEXT NOT NULL DEFAULT 'generated'
  CHECK (assignment_source IN ('generated','rotation','training','relief','field_supervisor','duty_ops','manual'));


-- Close the API pre-check race: leave, training and relief are mutually exclusive
-- at the D1 write boundary, not merely in UI validation.

CREATE TRIGGER IF NOT EXISTS trg_leave_no_training_or_relief_insert
BEFORE INSERT ON leave_requests
WHEN NEW.status IN ('pending','approved')
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM workforce_relief_assignments r
    WHERE r.staff_id=NEW.staff_id AND r.duty_date=NEW.date
      AND r.status IN ('pending','approved')
  ) THEN RAISE(ABORT, 'Leave conflicts with a pending or approved relief deployment') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM workforce_staff_markers m
    WHERE m.staff_id=NEW.staff_id AND m.date=NEW.date
      AND m.marker_code='T' AND m.status='approved'
  ) THEN RAISE(ABORT, 'Leave conflicts with an approved trainee assignment') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_leave_no_training_or_relief_update
BEFORE UPDATE OF staff_id,date,status ON leave_requests
WHEN NEW.status IN ('pending','approved')
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM workforce_relief_assignments r
    WHERE r.staff_id=NEW.staff_id AND r.duty_date=NEW.date
      AND r.status IN ('pending','approved')
  ) THEN RAISE(ABORT, 'Leave conflicts with a pending or approved relief deployment') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM workforce_staff_markers m
    WHERE m.staff_id=NEW.staff_id AND m.date=NEW.date
      AND m.marker_code='T' AND m.status='approved'
  ) THEN RAISE(ABORT, 'Leave conflicts with an approved trainee assignment') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_training_no_leave_or_relief_insert
BEFORE INSERT ON workforce_staff_markers
WHEN NEW.status='approved' AND NEW.marker_code='T'
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM leave_requests l
    WHERE l.staff_id=NEW.staff_id AND l.date=NEW.date
      AND l.status IN ('pending','approved')
  ) THEN RAISE(ABORT, 'Training conflicts with pending or approved leave') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM workforce_relief_assignments r
    WHERE r.staff_id=NEW.staff_id AND r.duty_date=NEW.date
      AND r.status IN ('pending','approved')
  ) THEN RAISE(ABORT, 'Training conflicts with a pending or approved relief deployment') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM shift_assignments sa
    JOIN schedules sc ON sc.id=sa.schedule_id
    WHERE sa.staff_id=NEW.staff_id AND sa.date=NEW.date
      AND sa.shift_code NOT IN ('O','L','PL','ML','SL')
      AND sc.id=(
        SELECT latest.id FROM schedules latest
        WHERE latest.month=sc.month AND latest.department_id=sc.department_id
        ORDER BY latest.generated_at DESC LIMIT 1
      )
  ) THEN RAISE(ABORT, 'Training conflicts with an existing rostered assignment') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_training_no_leave_or_relief_update
BEFORE UPDATE OF staff_id,date,status,marker_code ON workforce_staff_markers
WHEN NEW.status='approved' AND NEW.marker_code='T'
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM leave_requests l
    WHERE l.staff_id=NEW.staff_id AND l.date=NEW.date
      AND l.status IN ('pending','approved')
  ) THEN RAISE(ABORT, 'Training conflicts with pending or approved leave') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM workforce_relief_assignments r
    WHERE r.staff_id=NEW.staff_id AND r.duty_date=NEW.date
      AND r.status IN ('pending','approved')
  ) THEN RAISE(ABORT, 'Training conflicts with a pending or approved relief deployment') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_relief_no_leave_or_training_insert
BEFORE INSERT ON workforce_relief_assignments
WHEN NEW.status IN ('pending','approved')
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM staff s
    LEFT JOIN departments home ON home.id=s.department_id
    WHERE s.id=NEW.staff_id AND s.active=1
      AND s.department_id<>NEW.target_department_id
      AND (
        home.operational_team=1
        OR EXISTS (
          SELECT 1 FROM workforce_staff_designations d
          WHERE d.staff_id=s.id AND d.designation='Field Supervisor' AND d.relief_capable=1
        )
      )
  ) THEN RAISE(ABORT, 'Only active, eligible cross-desk controllers or Field Supervisors can receive relief') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM staff s
    JOIN departments home ON home.id=s.department_id
    WHERE s.id=NEW.staff_id AND home.operational_team=1
  ) AND NOT EXISTS (
    SELECT 1 FROM staff_department_qualifications q
    JOIN staff s ON s.id=q.staff_id
    WHERE q.staff_id=NEW.staff_id AND q.department_id=s.department_id
      AND q.relief_only=0 AND q.effective_from<=NEW.duty_date
      AND (q.effective_to IS NULL OR q.effective_to>=NEW.duty_date)
  ) THEN RAISE(ABORT, 'A current verified home-desk qualification is required for relief') END;
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM staff_department_qualifications q
    WHERE q.staff_id=NEW.staff_id AND q.department_id=NEW.target_department_id
      AND q.relief_only=1 AND q.effective_from<=NEW.duty_date
      AND (q.effective_to IS NULL OR q.effective_to>=NEW.duty_date)
      AND ((NEW.shift_code IN ('D','DC') AND q.can_day=1)
        OR (NEW.shift_code IN ('N','NC') AND q.can_night=1))
  ) THEN RAISE(ABORT, 'An effective relief-only qualification for the target shift is required') END;
  SELECT CASE WHEN NEW.shift_code IN ('N','NC') AND EXISTS (
    SELECT 1 FROM staff_shift_policies p
    WHERE p.staff_id=NEW.staff_id AND p.night_mode<>'allowed'
  ) AND NOT EXISTS (
    SELECT 1 FROM staff_shift_policies p
    JOIN workforce_shift_exceptions e ON e.staff_id=p.staff_id
    WHERE p.staff_id=NEW.staff_id AND p.night_mode='exception_only'
      AND e.date=NEW.duty_date AND e.shift_code=NEW.shift_code AND e.status='approved'
  ) THEN RAISE(ABORT, 'Night relief requires an allowed policy or approved date-specific exception') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM workforce_staff_designations d
    WHERE d.staff_id=NEW.staff_id AND d.designation='Field Supervisor' AND d.relief_capable=1
  ) AND NEW.display_code<>'FSA'
    THEN RAISE(ABORT, 'Field Supervisor deployments must use the FSA display code') END;
  SELECT CASE WHEN NEW.display_code='FSA' AND NOT EXISTS (
    SELECT 1 FROM workforce_staff_designations d
    WHERE d.staff_id=NEW.staff_id AND d.designation='Field Supervisor' AND d.relief_capable=1
  ) THEN RAISE(ABORT, 'FSA display is restricted to an authorised Field Supervisor') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM leave_requests l
    WHERE l.staff_id=NEW.staff_id AND l.date=NEW.duty_date
      AND l.status IN ('pending','approved')
  ) THEN RAISE(ABORT, 'Relief conflicts with pending or approved leave') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM workforce_staff_markers m
    WHERE m.staff_id=NEW.staff_id AND m.date=NEW.duty_date
      AND m.marker_code='T' AND m.status='approved'
  ) THEN RAISE(ABORT, 'Relief conflicts with an approved trainee assignment') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM shift_assignments sa
    JOIN schedules sc ON sc.id=sa.schedule_id
    WHERE sa.staff_id=NEW.staff_id AND sa.date=NEW.duty_date
      AND sa.shift_code NOT IN ('O','L','PL','ML','SL')
      AND NOT (
        sa.coverage_department_id=NEW.target_department_id
        AND sa.coverage_shift_code=NEW.shift_code
      )
      AND sc.id=(
        SELECT latest.id FROM schedules latest
        WHERE latest.month=sc.month AND latest.department_id=sc.department_id
        ORDER BY latest.generated_at DESC LIMIT 1
      )
  ) THEN RAISE(ABORT, 'Relief conflicts with an existing rostered assignment') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_relief_no_leave_or_training_update
BEFORE UPDATE OF staff_id,duty_date,status,target_department_id,shift_code,display_code ON workforce_relief_assignments
WHEN NEW.status IN ('pending','approved')
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM staff s
    LEFT JOIN departments home ON home.id=s.department_id
    WHERE s.id=NEW.staff_id AND s.active=1
      AND s.department_id<>NEW.target_department_id
      AND (
        home.operational_team=1
        OR EXISTS (
          SELECT 1 FROM workforce_staff_designations d
          WHERE d.staff_id=s.id AND d.designation='Field Supervisor' AND d.relief_capable=1
        )
      )
  ) THEN RAISE(ABORT, 'Only active, eligible cross-desk controllers or Field Supervisors can receive relief') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM staff s
    JOIN departments home ON home.id=s.department_id
    WHERE s.id=NEW.staff_id AND home.operational_team=1
  ) AND NOT EXISTS (
    SELECT 1 FROM staff_department_qualifications q
    JOIN staff s ON s.id=q.staff_id
    WHERE q.staff_id=NEW.staff_id AND q.department_id=s.department_id
      AND q.relief_only=0 AND q.effective_from<=NEW.duty_date
      AND (q.effective_to IS NULL OR q.effective_to>=NEW.duty_date)
  ) THEN RAISE(ABORT, 'A current verified home-desk qualification is required for relief') END;
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM staff_department_qualifications q
    WHERE q.staff_id=NEW.staff_id AND q.department_id=NEW.target_department_id
      AND q.relief_only=1 AND q.effective_from<=NEW.duty_date
      AND (q.effective_to IS NULL OR q.effective_to>=NEW.duty_date)
      AND ((NEW.shift_code IN ('D','DC') AND q.can_day=1)
        OR (NEW.shift_code IN ('N','NC') AND q.can_night=1))
  ) THEN RAISE(ABORT, 'An effective relief-only qualification for the target shift is required') END;
  SELECT CASE WHEN NEW.shift_code IN ('N','NC') AND EXISTS (
    SELECT 1 FROM staff_shift_policies p
    WHERE p.staff_id=NEW.staff_id AND p.night_mode<>'allowed'
  ) AND NOT EXISTS (
    SELECT 1 FROM staff_shift_policies p
    JOIN workforce_shift_exceptions e ON e.staff_id=p.staff_id
    WHERE p.staff_id=NEW.staff_id AND p.night_mode='exception_only'
      AND e.date=NEW.duty_date AND e.shift_code=NEW.shift_code AND e.status='approved'
  ) THEN RAISE(ABORT, 'Night relief requires an allowed policy or approved date-specific exception') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM workforce_staff_designations d
    WHERE d.staff_id=NEW.staff_id AND d.designation='Field Supervisor' AND d.relief_capable=1
  ) AND NEW.display_code<>'FSA'
    THEN RAISE(ABORT, 'Field Supervisor deployments must use the FSA display code') END;
  SELECT CASE WHEN NEW.display_code='FSA' AND NOT EXISTS (
    SELECT 1 FROM workforce_staff_designations d
    WHERE d.staff_id=NEW.staff_id AND d.designation='Field Supervisor' AND d.relief_capable=1
  ) THEN RAISE(ABORT, 'FSA display is restricted to an authorised Field Supervisor') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM leave_requests l
    WHERE l.staff_id=NEW.staff_id AND l.date=NEW.duty_date
      AND l.status IN ('pending','approved')
  ) THEN RAISE(ABORT, 'Relief conflicts with pending or approved leave') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM workforce_staff_markers m
    WHERE m.staff_id=NEW.staff_id AND m.date=NEW.duty_date
      AND m.marker_code='T' AND m.status='approved'
  ) THEN RAISE(ABORT, 'Relief conflicts with an approved trainee assignment') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM shift_assignments sa
    JOIN schedules sc ON sc.id=sa.schedule_id
    WHERE sa.staff_id=NEW.staff_id AND sa.date=NEW.duty_date
      AND sa.shift_code NOT IN ('O','L','PL','ML','SL')
      AND NOT (
        sa.coverage_department_id=NEW.target_department_id
        AND sa.coverage_shift_code=NEW.shift_code
      )
      AND sc.id=(
        SELECT latest.id FROM schedules latest
        WHERE latest.month=sc.month AND latest.department_id=sc.department_id
        ORDER BY latest.generated_at DESC LIMIT 1
      )
  ) THEN RAISE(ABORT, 'Relief conflicts with an existing rostered assignment') END;
END;


-- The UPDATE path must enforce the same existing-roster guard as INSERT.
CREATE TRIGGER IF NOT EXISTS trg_training_no_rostered_shift_update
BEFORE UPDATE OF staff_id,date,status,marker_code ON workforce_staff_markers
WHEN NEW.status='approved' AND NEW.marker_code='T'
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM shift_assignments sa
    JOIN schedules sc ON sc.id=sa.schedule_id
    WHERE sa.staff_id=NEW.staff_id AND sa.date=NEW.date
      AND sa.shift_code NOT IN ('O','L','PL','ML','SL')
      AND sc.id=(
        SELECT latest.id FROM schedules latest
        WHERE latest.month=sc.month AND latest.department_id=sc.department_id
        ORDER BY latest.generated_at DESC LIMIT 1
      )
  ) THEN RAISE(ABORT, 'Training conflicts with an existing rostered assignment') END;
END;

-- Independent review is enforced by D1 as well as the Worker route.
CREATE TRIGGER IF NOT EXISTS trg_relief_requires_independent_reviewer_insert
BEFORE INSERT ON workforce_relief_assignments
WHEN NEW.status='approved'
BEGIN
  SELECT CASE WHEN NEW.reviewed_by IS NULL OR NEW.reviewed_by=NEW.requested_by OR NEW.reviewed_at IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM staff reviewer
      JOIN role_permissions permission ON permission.role=reviewer.role
      WHERE reviewer.id=NEW.reviewed_by AND reviewer.active=1
        AND permission.permission='exceptions.approve'
    )
    THEN RAISE(ABORT, 'Relief approval requires a different active reviewer with exceptions.approve and an audit timestamp') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_relief_requires_independent_reviewer_update
BEFORE UPDATE OF status,reviewed_by,requested_by ON workforce_relief_assignments
WHEN NEW.status='approved'
BEGIN
  SELECT CASE WHEN NEW.reviewed_by IS NULL OR NEW.reviewed_by=NEW.requested_by OR NEW.reviewed_at IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM staff reviewer
      JOIN role_permissions permission ON permission.role=reviewer.role
      WHERE reviewer.id=NEW.reviewed_by AND reviewer.active=1
        AND permission.permission='exceptions.approve'
    )
    THEN RAISE(ABORT, 'Relief approval requires a different active reviewer with exceptions.approve and an audit timestamp') END;
END;

-- Roster rows must represent approved source facts. This protects the D1
-- boundary even when a write bypasses the Worker API.
CREATE TRIGGER IF NOT EXISTS trg_shift_assignment_workforce_guard_insert
BEFORE INSERT ON shift_assignments
BEGIN
  SELECT CASE WHEN NEW.shift_code IN ('D','N','DC','NC','T','FSA')
    AND EXISTS (
      SELECT 1 FROM leave_requests l
      WHERE l.staff_id=NEW.staff_id AND l.date=NEW.date AND l.status='approved'
    )
    THEN RAISE(ABORT, 'Rostered work conflicts with approved leave') END;

  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM workforce_staff_markers m
    WHERE m.staff_id=NEW.staff_id AND m.date=NEW.date
      AND m.marker_code='T' AND m.status='approved'
  ) AND NEW.shift_code<>'T'
    THEN RAISE(ABORT, 'Rostered work conflicts with an approved trainee assignment') END;

  SELECT CASE WHEN NEW.shift_code='T' AND NOT EXISTS (
    SELECT 1 FROM workforce_staff_markers m
    WHERE m.staff_id=NEW.staff_id AND m.date=NEW.date
      AND m.marker_code='T' AND m.status='approved'
  ) THEN RAISE(ABORT, 'Trainee roster code requires an approved training marker') END;

  SELECT CASE WHEN NEW.shift_code IN ('D','N','DC','NC','T','FSA') AND EXISTS (
    SELECT 1 FROM workforce_relief_assignments r
    WHERE r.staff_id=NEW.staff_id AND r.duty_date=NEW.date
      AND r.status IN ('pending','approved')
      AND NOT (
        NEW.coverage_department_id=r.target_department_id
        AND NEW.coverage_shift_code=r.shift_code
      )
  ) THEN RAISE(ABORT, 'Rostered work conflicts with a pending or approved relief deployment') END;

  SELECT CASE WHEN NEW.coverage_department_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM workforce_relief_assignments r
    WHERE r.staff_id=NEW.staff_id AND r.duty_date=NEW.date
      AND r.target_department_id=NEW.coverage_department_id
      AND r.shift_code=NEW.coverage_shift_code
      AND r.display_code=NEW.shift_code AND r.status='approved'
  ) THEN RAISE(ABORT, 'Cross-desk roster metadata requires a matching approved relief allocation') END;

  SELECT CASE WHEN NEW.shift_code='FSA' AND NEW.assignment_source<>'field_supervisor'
    THEN RAISE(ABORT, 'FSA roster code is reserved for a Field Supervisor deployment') END;

  SELECT CASE WHEN NEW.assignment_source='field_supervisor' AND NOT EXISTS (
    SELECT 1 FROM workforce_relief_assignments r
    WHERE r.staff_id=NEW.staff_id AND r.duty_date=NEW.date
      AND r.target_department_id=NEW.coverage_department_id
      AND r.shift_code=NEW.coverage_shift_code
      AND r.display_code='FSA' AND r.status='approved'
  ) THEN RAISE(ABORT, 'Field Supervisor roster entry requires approved FSA relief') END;

  SELECT CASE WHEN NEW.assignment_source='relief' AND NOT EXISTS (
    SELECT 1 FROM workforce_relief_assignments r
    WHERE r.staff_id=NEW.staff_id AND r.duty_date=NEW.date
      AND r.target_department_id=NEW.coverage_department_id
      AND r.shift_code=NEW.coverage_shift_code
      AND r.display_code=NEW.shift_code AND r.status='approved'
  ) THEN RAISE(ABORT, 'Relief roster entry requires a matching approved deployment') END;

  SELECT CASE WHEN NEW.assignment_source='training' AND NEW.shift_code<>'T'
    THEN RAISE(ABORT, 'Training assignment source requires the T roster code') END;

  SELECT CASE WHEN NEW.assignment_source='duty_ops' AND NOT EXISTS (
    SELECT 1 FROM duty_ops_assignments doa
    JOIN schedules sc ON sc.id=NEW.schedule_id
    WHERE doa.manager_staff_id=NEW.staff_id AND doa.duty_date=NEW.date
      AND doa.coverage_department_id=sc.department_id
      AND doa.status IN ('assigned','confirmed')
  ) THEN RAISE(ABORT, 'Duty Ops roster entry requires a named team-cover rota assignment') END;

  SELECT CASE WHEN NEW.shift_code IN ('D','N','DC','NC') AND NEW.coverage_department_id IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM schedules sc JOIN departments d ON d.id=sc.department_id
      WHERE sc.id=NEW.schedule_id AND NEW.shift_code IN (d.day_code,d.night_code)
    ) THEN RAISE(ABORT, 'Primary roster shift code does not match the receiving desk') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_shift_assignment_workforce_guard_update
BEFORE UPDATE OF staff_id,date,shift_code,coverage_department_id,coverage_shift_code,assignment_source,schedule_id
ON shift_assignments
BEGIN
  SELECT CASE WHEN NEW.shift_code IN ('D','N','DC','NC','T','FSA')
    AND EXISTS (
      SELECT 1 FROM leave_requests l
      WHERE l.staff_id=NEW.staff_id AND l.date=NEW.date AND l.status='approved'
    )
    THEN RAISE(ABORT, 'Rostered work conflicts with approved leave') END;

  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM workforce_staff_markers m
    WHERE m.staff_id=NEW.staff_id AND m.date=NEW.date
      AND m.marker_code='T' AND m.status='approved'
  ) AND NEW.shift_code<>'T'
    THEN RAISE(ABORT, 'Rostered work conflicts with an approved trainee assignment') END;

  SELECT CASE WHEN NEW.shift_code='T' AND NOT EXISTS (
    SELECT 1 FROM workforce_staff_markers m
    WHERE m.staff_id=NEW.staff_id AND m.date=NEW.date
      AND m.marker_code='T' AND m.status='approved'
  ) THEN RAISE(ABORT, 'Trainee roster code requires an approved training marker') END;

  SELECT CASE WHEN NEW.shift_code IN ('D','N','DC','NC','T','FSA') AND EXISTS (
    SELECT 1 FROM workforce_relief_assignments r
    WHERE r.staff_id=NEW.staff_id AND r.duty_date=NEW.date
      AND r.status IN ('pending','approved')
      AND NOT (
        NEW.coverage_department_id=r.target_department_id
        AND NEW.coverage_shift_code=r.shift_code
      )
  ) THEN RAISE(ABORT, 'Rostered work conflicts with a pending or approved relief deployment') END;

  SELECT CASE WHEN NEW.coverage_department_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM workforce_relief_assignments r
    WHERE r.staff_id=NEW.staff_id AND r.duty_date=NEW.date
      AND r.target_department_id=NEW.coverage_department_id
      AND r.shift_code=NEW.coverage_shift_code
      AND r.display_code=NEW.shift_code AND r.status='approved'
  ) THEN RAISE(ABORT, 'Cross-desk roster metadata requires a matching approved relief allocation') END;

  SELECT CASE WHEN NEW.shift_code='FSA' AND NEW.assignment_source<>'field_supervisor'
    THEN RAISE(ABORT, 'FSA roster code is reserved for a Field Supervisor deployment') END;

  SELECT CASE WHEN NEW.assignment_source='field_supervisor' AND NOT EXISTS (
    SELECT 1 FROM workforce_relief_assignments r
    WHERE r.staff_id=NEW.staff_id AND r.duty_date=NEW.date
      AND r.target_department_id=NEW.coverage_department_id
      AND r.shift_code=NEW.coverage_shift_code
      AND r.display_code='FSA' AND r.status='approved'
  ) THEN RAISE(ABORT, 'Field Supervisor roster entry requires approved FSA relief') END;

  SELECT CASE WHEN NEW.assignment_source='relief' AND NOT EXISTS (
    SELECT 1 FROM workforce_relief_assignments r
    WHERE r.staff_id=NEW.staff_id AND r.duty_date=NEW.date
      AND r.target_department_id=NEW.coverage_department_id
      AND r.shift_code=NEW.coverage_shift_code
      AND r.display_code=NEW.shift_code AND r.status='approved'
  ) THEN RAISE(ABORT, 'Relief roster entry requires a matching approved deployment') END;

  SELECT CASE WHEN NEW.assignment_source='training' AND NEW.shift_code<>'T'
    THEN RAISE(ABORT, 'Training assignment source requires the T roster code') END;

  SELECT CASE WHEN NEW.assignment_source='duty_ops' AND NOT EXISTS (
    SELECT 1 FROM duty_ops_assignments doa
    JOIN schedules sc ON sc.id=NEW.schedule_id
    WHERE doa.manager_staff_id=NEW.staff_id AND doa.duty_date=NEW.date
      AND doa.coverage_department_id=sc.department_id
      AND doa.status IN ('assigned','confirmed')
  ) THEN RAISE(ABORT, 'Duty Ops roster entry requires a named team-cover rota assignment') END;

  SELECT CASE WHEN NEW.shift_code IN ('D','N','DC','NC') AND NEW.coverage_department_id IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM schedules sc JOIN departments d ON d.id=sc.department_id
      WHERE sc.id=NEW.schedule_id AND NEW.shift_code IN (d.day_code,d.night_code)
    ) THEN RAISE(ABORT, 'Primary roster shift code does not match the receiving desk') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_shift_assignment_locked_source_update
BEFORE UPDATE OF shift_code,coverage_department_id,coverage_shift_code,assignment_source
ON shift_assignments
WHEN OLD.assignment_source IN ('rotation','training','relief','field_supervisor','duty_ops')
  AND (
    NEW.shift_code IS NOT OLD.shift_code
    OR NEW.coverage_department_id IS NOT OLD.coverage_department_id
    OR NEW.coverage_shift_code IS NOT OLD.coverage_shift_code
    OR NEW.assignment_source IS NOT OLD.assignment_source
  )
BEGIN
  SELECT RAISE(ABORT, 'Locked workforce assignments cannot be edited');
END;


-- Approved leave on an already-published shift is a real coverage absence.
-- Rebuild both shortage guards to subtract those rows before allocating relief.
DROP TRIGGER IF EXISTS trg_relief_shortage_capacity_insert;
DROP TRIGGER IF EXISTS trg_relief_shortage_capacity_update;

CREATE TRIGGER trg_relief_shortage_capacity_insert
BEFORE INSERT ON workforce_relief_assignments
WHEN NEW.status IN ('pending','approved')
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM departments d
    WHERE d.id=NEW.target_department_id AND NEW.shift_code IN (d.day_code,d.night_code)
  ) THEN RAISE(ABORT, 'Relief shift code does not belong to the receiving desk') END;

  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM schedules sc
    WHERE sc.month = substr(NEW.duty_date,1,7)
      AND sc.department_id = NEW.target_department_id
  ) THEN RAISE(ABORT, 'Generate the receiving desk roster before requesting relief') END;

  SELECT CASE WHEN
    (
      SELECT COUNT(*) FROM shift_assignments sa
      WHERE sa.schedule_id = (
        SELECT sc.id FROM schedules sc
        WHERE sc.month = substr(NEW.duty_date,1,7)
          AND sc.department_id = NEW.target_department_id
        ORDER BY sc.generated_at DESC LIMIT 1
      )
      AND sa.date = NEW.duty_date
      AND EXISTS (SELECT 1 FROM staff s WHERE s.id=sa.staff_id AND s.active=1)
      AND sa.shift_code NOT IN ('O','L','PL','ML','SL','T')
      AND (
        (sa.coverage_department_id = NEW.target_department_id AND sa.coverage_shift_code = NEW.shift_code)
        OR (sa.coverage_department_id IS NULL AND sa.shift_code = NEW.shift_code)
      )
      AND NOT EXISTS (
        SELECT 1 FROM leave_requests l
        WHERE l.staff_id=sa.staff_id AND l.date=sa.date AND l.status='approved'
      )
    )
    +
    (
      SELECT COUNT(*) FROM workforce_relief_assignments r
      WHERE r.target_department_id = NEW.target_department_id
        AND r.duty_date = NEW.duty_date
        AND r.shift_code = NEW.shift_code
        AND r.status IN ('pending','approved')
        AND EXISTS (SELECT 1 FROM staff s WHERE s.id=r.staff_id AND s.active=1)
        AND NOT EXISTS (
          SELECT 1 FROM shift_assignments sa
          WHERE sa.schedule_id = (
            SELECT sc.id FROM schedules sc
            WHERE sc.month = substr(NEW.duty_date,1,7)
              AND sc.department_id = NEW.target_department_id
            ORDER BY sc.generated_at DESC LIMIT 1
          )
          AND sa.staff_id = r.staff_id AND sa.date = r.duty_date
          AND sa.coverage_department_id = r.target_department_id
          AND sa.coverage_shift_code = r.shift_code
        )
    )
    >= (
      SELECT CASE WHEN NEW.shift_code = d.day_code THEN d.day_min ELSE d.night_min END
      FROM departments d WHERE d.id = NEW.target_department_id
    )
    THEN RAISE(ABORT, 'No uncovered minimum remains for this relief request')
  END;
END;

CREATE TRIGGER trg_relief_shortage_capacity_update
BEFORE UPDATE OF status,duty_date,target_department_id,shift_code ON workforce_relief_assignments
WHEN NEW.status IN ('pending','approved')
  AND (OLD.status NOT IN ('pending','approved')
    OR NEW.duty_date IS NOT OLD.duty_date
    OR NEW.target_department_id IS NOT OLD.target_department_id
    OR NEW.shift_code IS NOT OLD.shift_code)
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM departments d
    WHERE d.id=NEW.target_department_id AND NEW.shift_code IN (d.day_code,d.night_code)
  ) THEN RAISE(ABORT, 'Relief shift code does not belong to the receiving desk') END;

  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM schedules sc
    WHERE sc.month=substr(NEW.duty_date,1,7) AND sc.department_id=NEW.target_department_id
  ) THEN RAISE(ABORT, 'Generate the receiving desk roster before requesting relief') END;

  SELECT CASE WHEN
    (
      SELECT COUNT(*) FROM shift_assignments sa
      WHERE sa.schedule_id = (
        SELECT sc.id FROM schedules sc
        WHERE sc.month = substr(NEW.duty_date,1,7)
          AND sc.department_id = NEW.target_department_id
        ORDER BY sc.generated_at DESC LIMIT 1
      )
      AND sa.date = NEW.duty_date
      AND EXISTS (SELECT 1 FROM staff s WHERE s.id=sa.staff_id AND s.active=1)
      AND sa.shift_code NOT IN ('O','L','PL','ML','SL','T')
      AND (
        (sa.coverage_department_id = NEW.target_department_id AND sa.coverage_shift_code = NEW.shift_code)
        OR (sa.coverage_department_id IS NULL AND sa.shift_code = NEW.shift_code)
      )
      AND NOT EXISTS (
        SELECT 1 FROM leave_requests l
        WHERE l.staff_id=sa.staff_id AND l.date=sa.date AND l.status='approved'
      )
    )
    +
    (
      SELECT COUNT(*) FROM workforce_relief_assignments r
      WHERE r.id <> OLD.id
        AND r.target_department_id = NEW.target_department_id
        AND r.duty_date = NEW.duty_date
        AND r.shift_code = NEW.shift_code
        AND r.status IN ('pending','approved')
        AND EXISTS (SELECT 1 FROM staff s WHERE s.id=r.staff_id AND s.active=1)
        AND NOT EXISTS (
          SELECT 1 FROM shift_assignments sa
          WHERE sa.schedule_id = (
            SELECT sc.id FROM schedules sc
            WHERE sc.month = substr(NEW.duty_date,1,7)
              AND sc.department_id = NEW.target_department_id
            ORDER BY sc.generated_at DESC LIMIT 1
          )
          AND sa.staff_id = r.staff_id AND sa.date = r.duty_date
          AND sa.coverage_department_id = r.target_department_id
          AND sa.coverage_shift_code = r.shift_code
        )
    )
    >= (
      SELECT CASE WHEN NEW.shift_code = d.day_code THEN d.day_min ELSE d.night_min END
      FROM departments d WHERE d.id = NEW.target_department_id
    )
    THEN RAISE(ABORT, 'No uncovered minimum remains for this relief approval')
  END;
END;
