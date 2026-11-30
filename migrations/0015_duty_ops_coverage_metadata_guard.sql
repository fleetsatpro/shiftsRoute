-- 0015_duty_ops_coverage_metadata_guard.sql
-- A primary Duty Ops team-cover row is not a workforce relief allocation.
-- Let the generic coverage-metadata guard pass only for assignment_source='duty_ops';
-- the dedicated Duty Ops guard still requires a matching manager/date/team rota row.
-- All other non-null coverage metadata continues to require approved relief.

DROP TRIGGER IF EXISTS trg_shift_assignment_workforce_guard_insert;
DROP TRIGGER IF EXISTS trg_shift_assignment_workforce_guard_update;

CREATE TRIGGER trg_shift_assignment_workforce_guard_insert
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

  SELECT CASE WHEN NEW.coverage_department_id IS NOT NULL AND NEW.assignment_source<>'duty_ops' AND NOT EXISTS (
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

CREATE TRIGGER trg_shift_assignment_workforce_guard_update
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

  SELECT CASE WHEN NEW.coverage_department_id IS NOT NULL AND NEW.assignment_source<>'duty_ops' AND NOT EXISTS (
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
