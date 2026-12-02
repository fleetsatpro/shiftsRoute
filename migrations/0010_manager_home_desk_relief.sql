-- 0010_manager_home_desk_relief.sql
-- Allow a named Duty Ops Manager to provide a second SCE day-relief shift
-- on their home desk when the other manager is primary and a real shortage exists.
-- The application must still validate off-cycle, recovery, max streak, qualifications,
-- the primary manager and an actual shortfall before creating the relief record.

DROP TRIGGER IF EXISTS trg_relief_no_leave_or_training_insert;
DROP TRIGGER IF EXISTS trg_relief_no_leave_or_training_update;

CREATE TRIGGER trg_relief_no_leave_or_training_insert
BEFORE INSERT ON workforce_relief_assignments
WHEN NEW.status IN ('pending','approved')
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM staff s
    LEFT JOIN departments home ON home.id=s.department_id
    WHERE s.id=NEW.staff_id AND s.active=1
      AND (
        s.department_id<>NEW.target_department_id
        OR (
          s.role='duty_ops_manager'
          AND NEW.target_department_id='SCE'
          AND NEW.shift_code='DC'
          AND EXISTS (
            SELECT 1 FROM workforce_staff_designations d
            WHERE d.staff_id=s.id AND d.designation='Duty Ops Manager'
          )
        )
      )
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
    JOIN staff s ON s.id=q.staff_id
    WHERE q.staff_id=NEW.staff_id AND q.department_id=NEW.target_department_id
      AND (
        q.relief_only=1
        OR (
          q.relief_only=0
          AND s.role='duty_ops_manager'
          AND s.department_id=NEW.target_department_id
          AND NEW.target_department_id='SCE'
          AND NEW.shift_code='DC'
          AND EXISTS (
            SELECT 1 FROM workforce_staff_designations d
            WHERE d.staff_id=s.id AND d.designation='Duty Ops Manager'
          )
        )
      )
      AND q.effective_from<=NEW.duty_date
      AND (q.effective_to IS NULL OR q.effective_to>=NEW.duty_date)
      AND ((NEW.shift_code IN ('D','DC') AND q.can_day=1)
        OR (NEW.shift_code IN ('N','NC') AND q.can_night=1))
  ) THEN RAISE(ABORT, 'An effective relief-only qualification for the target shift is required') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM staff s JOIN workforce_staff_designations d ON d.staff_id=s.id
    WHERE s.id=NEW.staff_id AND s.role='duty_ops_manager' AND d.designation='Duty Ops Manager'
  ) AND NEW.shift_code IN ('N','NC')
    THEN RAISE(ABORT, 'Duty Ops Managers may relieve on SCE day shift only') END;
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

CREATE TRIGGER trg_relief_no_leave_or_training_update
BEFORE UPDATE OF staff_id,duty_date,status,target_department_id,shift_code,display_code ON workforce_relief_assignments
WHEN NEW.status IN ('pending','approved')
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM staff s
    LEFT JOIN departments home ON home.id=s.department_id
    WHERE s.id=NEW.staff_id AND s.active=1
      AND (
        s.department_id<>NEW.target_department_id
        OR (
          s.role='duty_ops_manager'
          AND NEW.target_department_id='SCE'
          AND NEW.shift_code='DC'
          AND EXISTS (
            SELECT 1 FROM workforce_staff_designations d
            WHERE d.staff_id=s.id AND d.designation='Duty Ops Manager'
          )
        )
      )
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
    JOIN staff s ON s.id=q.staff_id
    WHERE q.staff_id=NEW.staff_id AND q.department_id=NEW.target_department_id
      AND (
        q.relief_only=1
        OR (
          q.relief_only=0
          AND s.role='duty_ops_manager'
          AND s.department_id=NEW.target_department_id
          AND NEW.target_department_id='SCE'
          AND NEW.shift_code='DC'
          AND EXISTS (
            SELECT 1 FROM workforce_staff_designations d
            WHERE d.staff_id=s.id AND d.designation='Duty Ops Manager'
          )
        )
      )
      AND q.effective_from<=NEW.duty_date
      AND (q.effective_to IS NULL OR q.effective_to>=NEW.duty_date)
      AND ((NEW.shift_code IN ('D','DC') AND q.can_day=1)
        OR (NEW.shift_code IN ('N','NC') AND q.can_night=1))
  ) THEN RAISE(ABORT, 'An effective relief-only qualification for the target shift is required') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM staff s JOIN workforce_staff_designations d ON d.staff_id=s.id
    WHERE s.id=NEW.staff_id AND s.role='duty_ops_manager' AND d.designation='Duty Ops Manager'
  ) AND NEW.shift_code IN ('N','NC')
    THEN RAISE(ABORT, 'Duty Ops Managers may relieve on SCE day shift only') END;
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
