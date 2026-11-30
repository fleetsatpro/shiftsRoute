-- 0008_non_negotiable_minimum_coverage.sql
-- Hard coverage floors for the 24/7 operational desks:
--   ISOC: at least 3 day and 3 night controllers, every calendar day.
--   SCE:  at least 2 day and 1 night controllers, every calendar day.
--
-- Drafts may show shortages so Duty Ops can resolve them. A draft may not be
-- published until every day/night shift meets its floor. Approved leave may not
-- reduce an already-published shift below its floor. Pending leave is treated
-- as a planned absence by relief-capacity checks so relief can be arranged first.

UPDATE departments
SET day_min = MAX(day_min, CASE id WHEN 'ISOC' THEN 3 WHEN 'SCE' THEN 2 ELSE day_min END),
    day_max = MAX(day_max, CASE id WHEN 'ISOC' THEN 3 WHEN 'SCE' THEN 2 ELSE day_max END),
    night_min = MAX(night_min, CASE id WHEN 'ISOC' THEN 3 WHEN 'SCE' THEN 1 ELSE night_min END),
    night_max = MAX(night_max, CASE id WHEN 'ISOC' THEN 3 WHEN 'SCE' THEN 1 ELSE night_max END)
WHERE id IN ('ISOC','SCE');

CREATE TRIGGER trg_departments_minimum_coverage_insert
BEFORE INSERT ON departments
WHEN (NEW.id='ISOC' AND (
    NEW.operational_team<>1 OR NEW.day_code<>'D' OR NEW.night_code<>'N'
    OR NEW.day_min<3 OR NEW.day_max<NEW.day_min
    OR NEW.night_min<3 OR NEW.night_max<NEW.night_min
  ))
  OR (NEW.id='SCE' AND (
    NEW.operational_team<>1 OR NEW.day_code<>'DC' OR NEW.night_code<>'NC'
    OR NEW.day_min<2 OR NEW.day_max<NEW.day_min
    OR NEW.night_min<1 OR NEW.night_max<NEW.night_min
  ))
BEGIN
  SELECT RAISE(ABORT, 'Operational desk minimum staffing floors cannot be lowered');
END;

CREATE TRIGGER trg_departments_minimum_coverage_update
BEFORE UPDATE OF operational_team,day_code,night_code,day_min,day_max,night_min,night_max
ON departments
WHEN (NEW.id='ISOC' AND (
    NEW.operational_team<>1 OR NEW.day_code<>'D' OR NEW.night_code<>'N'
    OR NEW.day_min<3 OR NEW.day_max<NEW.day_min
    OR NEW.night_min<3 OR NEW.night_max<NEW.night_min
  ))
  OR (NEW.id='SCE' AND (
    NEW.operational_team<>1 OR NEW.day_code<>'DC' OR NEW.night_code<>'NC'
    OR NEW.day_min<2 OR NEW.day_max<NEW.day_min
    OR NEW.night_min<1 OR NEW.night_max<NEW.night_min
  ))
BEGIN
  SELECT RAISE(ABORT, 'Operational desk minimum staffing floors cannot be lowered');
END;

-- An operational schedule is publishable only when its complete calendar month
-- meets both floors every day. Coverage metadata is authoritative for borrowed
-- staff and FSA; trainees, leave, inactive staff and off-days never count.
CREATE TRIGGER trg_schedule_minimum_coverage_publish
BEFORE UPDATE OF status ON schedules
WHEN NEW.status='published' AND OLD.status<>'published'
BEGIN
  SELECT CASE WHEN EXISTS (
    WITH RECURSIVE calendar(date_value) AS (
      SELECT NEW.month || '-01'
      UNION ALL
      SELECT date(date_value, '+1 day') FROM calendar
      WHERE date_value < date(NEW.month || '-01', '+1 month', '-1 day')
    )
    SELECT 1
    FROM calendar cal
    JOIN departments dep ON dep.id=NEW.department_id AND dep.operational_team=1
    WHERE
      (SELECT COUNT(DISTINCT sa.staff_id)
       FROM shift_assignments sa
       JOIN staff st ON st.id=sa.staff_id AND st.active=1
       WHERE sa.schedule_id=NEW.id AND sa.date=cal.date_value
         AND COALESCE(sa.coverage_department_id,NEW.department_id)=NEW.department_id
         AND COALESCE(sa.coverage_shift_code,sa.shift_code)=dep.day_code
         AND sa.shift_code NOT IN ('O','L','PL','ML','SL','T')
         AND NOT EXISTS (
           SELECT 1 FROM leave_requests lr
           WHERE lr.staff_id=sa.staff_id AND lr.date=sa.date AND lr.status='approved'
         )
      ) < dep.day_min
      OR
      (SELECT COUNT(DISTINCT sa.staff_id)
       FROM shift_assignments sa
       JOIN staff st ON st.id=sa.staff_id AND st.active=1
       WHERE sa.schedule_id=NEW.id AND sa.date=cal.date_value
         AND COALESCE(sa.coverage_department_id,NEW.department_id)=NEW.department_id
         AND COALESCE(sa.coverage_shift_code,sa.shift_code)=dep.night_code
         AND sa.shift_code NOT IN ('O','L','PL','ML','SL','T')
         AND NOT EXISTS (
           SELECT 1 FROM leave_requests lr
           WHERE lr.staff_id=sa.staff_id AND lr.date=sa.date AND lr.status='approved'
         )
      ) < dep.night_min
  )
  THEN RAISE(ABORT, 'Cannot publish schedule: minimum staffing coverage is not met on every day and night shift') END;
END;

-- A published roster cannot be made under-covered by direct row edits.
-- Published status can only be reached through an UPDATE, where the
-- complete calendar month is checked. Direct INSERT of a published schedule
-- would otherwise bypass that validation.
CREATE TRIGGER trg_schedule_no_published_insert
BEFORE INSERT ON schedules
WHEN NEW.status='published'
  AND EXISTS (SELECT 1 FROM departments dep WHERE dep.id=NEW.department_id AND dep.operational_team=1)
BEGIN
  SELECT RAISE(ABORT, 'Create schedules as drafts and pass the minimum coverage gate before publishing');
END;

CREATE TRIGGER trg_published_shift_assignments_no_insert
BEFORE INSERT ON shift_assignments
WHEN EXISTS (
  SELECT 1 FROM schedules sc
  JOIN departments dep ON dep.id=sc.department_id AND dep.operational_team=1
  WHERE sc.id=NEW.schedule_id AND sc.status='published'
)
BEGIN
  SELECT RAISE(ABORT, 'Published schedules are immutable; generate a new draft version');
END;

CREATE TRIGGER trg_published_shift_assignments_no_update
BEFORE UPDATE ON shift_assignments
WHEN EXISTS (
  SELECT 1 FROM schedules sc
  JOIN departments dep ON dep.id=sc.department_id AND dep.operational_team=1
  WHERE sc.id IN (OLD.schedule_id,NEW.schedule_id) AND sc.status='published'
)
BEGIN
  SELECT RAISE(ABORT, 'Published schedules are immutable; generate a new draft version');
END;

CREATE TRIGGER trg_published_shift_assignments_no_delete
BEFORE DELETE ON shift_assignments
WHEN EXISTS (
  SELECT 1 FROM schedules sc
  JOIN departments dep ON dep.id=sc.department_id AND dep.operational_team=1
  WHERE sc.id=OLD.schedule_id AND sc.status='published'
)
BEGIN
  SELECT RAISE(ABORT, 'Published schedules are immutable; generate a new draft version');
END;

CREATE TRIGGER trg_published_schedule_no_rollback
BEFORE UPDATE OF status ON schedules
WHEN OLD.status='published' AND NEW.status<>'published'
BEGIN
  SELECT RAISE(ABORT, 'Published schedules cannot be reverted; generate a new draft version');
END;

-- If an approved leave is added to a published schedule, remove that employee
-- from the coverage count first. The leave is accepted only when the remaining
-- roster on that exact desk/shift still meets the hard minimum. Relief must be
-- materialised in a newly published schedule before leave approval.
CREATE TRIGGER trg_leave_published_minimum_coverage_insert
BEFORE INSERT ON leave_requests
WHEN NEW.status='approved'
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1
    FROM schedules sc
    JOIN departments dep ON dep.id=sc.department_id AND dep.operational_team=1
    JOIN shift_assignments subject ON subject.schedule_id=sc.id
      AND subject.staff_id=NEW.staff_id AND subject.date=NEW.date
    JOIN staff subject_staff ON subject_staff.id=subject.staff_id AND subject_staff.active=1
    WHERE sc.status='published'
      AND sc.id=(
        SELECT latest.id FROM schedules latest
        WHERE latest.month=sc.month AND latest.department_id=sc.department_id
          AND latest.status='published'
        ORDER BY latest.generated_at DESC LIMIT 1
      )
      AND COALESCE(subject.coverage_department_id,sc.department_id)=sc.department_id
      AND subject.shift_code NOT IN ('O','L','PL','ML','SL','T')
      AND (
        (COALESCE(subject.coverage_shift_code,subject.shift_code)=dep.day_code
          AND (SELECT COUNT(DISTINCT sa.staff_id)
               FROM shift_assignments sa
               JOIN staff st ON st.id=sa.staff_id AND st.active=1
               WHERE sa.schedule_id=sc.id AND sa.date=NEW.date
                 AND sa.staff_id<>NEW.staff_id
                 AND COALESCE(sa.coverage_department_id,sc.department_id)=sc.department_id
                 AND COALESCE(sa.coverage_shift_code,sa.shift_code)=dep.day_code
                 AND sa.shift_code NOT IN ('O','L','PL','ML','SL','T')
                 AND NOT EXISTS (
                   SELECT 1 FROM leave_requests lr
                   WHERE lr.staff_id=sa.staff_id AND lr.date=sa.date AND lr.status='approved'
                 )
          ) < dep.day_min)
        OR
        (COALESCE(subject.coverage_shift_code,subject.shift_code)=dep.night_code
          AND (SELECT COUNT(DISTINCT sa.staff_id)
               FROM shift_assignments sa
               JOIN staff st ON st.id=sa.staff_id AND st.active=1
               WHERE sa.schedule_id=sc.id AND sa.date=NEW.date
                 AND sa.staff_id<>NEW.staff_id
                 AND COALESCE(sa.coverage_department_id,sc.department_id)=sc.department_id
                 AND COALESCE(sa.coverage_shift_code,sa.shift_code)=dep.night_code
                 AND sa.shift_code NOT IN ('O','L','PL','ML','SL','T')
                 AND NOT EXISTS (
                   SELECT 1 FROM leave_requests lr
                   WHERE lr.staff_id=sa.staff_id AND lr.date=sa.date AND lr.status='approved'
                 )
          ) < dep.night_min)
      )
  )
  THEN RAISE(ABORT, 'Approved leave would reduce a published shift below its mandatory staffing minimum') END;
END;

CREATE TRIGGER trg_leave_published_minimum_coverage_update
BEFORE UPDATE OF staff_id,date,status ON leave_requests
WHEN NEW.status='approved'
  AND (OLD.status<>'approved' OR NEW.staff_id IS NOT OLD.staff_id OR NEW.date IS NOT OLD.date)
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1
    FROM schedules sc
    JOIN departments dep ON dep.id=sc.department_id AND dep.operational_team=1
    JOIN shift_assignments subject ON subject.schedule_id=sc.id
      AND subject.staff_id=NEW.staff_id AND subject.date=NEW.date
    JOIN staff subject_staff ON subject_staff.id=subject.staff_id AND subject_staff.active=1
    WHERE sc.status='published'
      AND sc.id=(
        SELECT latest.id FROM schedules latest
        WHERE latest.month=sc.month AND latest.department_id=sc.department_id
          AND latest.status='published'
        ORDER BY latest.generated_at DESC LIMIT 1
      )
      AND COALESCE(subject.coverage_department_id,sc.department_id)=sc.department_id
      AND subject.shift_code NOT IN ('O','L','PL','ML','SL','T')
      AND (
        (COALESCE(subject.coverage_shift_code,subject.shift_code)=dep.day_code
          AND (SELECT COUNT(DISTINCT sa.staff_id)
               FROM shift_assignments sa
               JOIN staff st ON st.id=sa.staff_id AND st.active=1
               WHERE sa.schedule_id=sc.id AND sa.date=NEW.date
                 AND sa.staff_id<>NEW.staff_id
                 AND COALESCE(sa.coverage_department_id,sc.department_id)=sc.department_id
                 AND COALESCE(sa.coverage_shift_code,sa.shift_code)=dep.day_code
                 AND sa.shift_code NOT IN ('O','L','PL','ML','SL','T')
                 AND NOT EXISTS (
                   SELECT 1 FROM leave_requests lr
                   WHERE lr.staff_id=sa.staff_id AND lr.date=sa.date AND lr.status='approved'
                 )
          ) < dep.day_min)
        OR
        (COALESCE(subject.coverage_shift_code,subject.shift_code)=dep.night_code
          AND (SELECT COUNT(DISTINCT sa.staff_id)
               FROM shift_assignments sa
               JOIN staff st ON st.id=sa.staff_id AND st.active=1
               WHERE sa.schedule_id=sc.id AND sa.date=NEW.date
                 AND sa.staff_id<>NEW.staff_id
                 AND COALESCE(sa.coverage_department_id,sc.department_id)=sc.department_id
                 AND COALESCE(sa.coverage_shift_code,sa.shift_code)=dep.night_code
                 AND sa.shift_code NOT IN ('O','L','PL','ML','SL','T')
                 AND NOT EXISTS (
                   SELECT 1 FROM leave_requests lr
                   WHERE lr.staff_id=sa.staff_id AND lr.date=sa.date AND lr.status='approved'
                 )
          ) < dep.night_min)
      )
  )
  THEN RAISE(ABORT, 'Approved leave would reduce a published shift below its mandatory staffing minimum') END;
END;

-- Planned leave (pending or approved) reserves the uncovered slot for relief
-- capacity checks. This lets Duty Ops approve and materialise cover before the
-- leave itself is approved. Relief workers with their own leave remain ineligible.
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
    WHERE sc.month=substr(NEW.duty_date,1,7) AND sc.department_id=NEW.target_department_id
  ) THEN RAISE(ABORT, 'Generate the receiving desk roster before requesting relief') END;

  SELECT CASE WHEN
    (
      SELECT COUNT(*) FROM shift_assignments sa
      WHERE sa.schedule_id=(
        SELECT sc.id FROM schedules sc
        WHERE sc.month=substr(NEW.duty_date,1,7) AND sc.department_id=NEW.target_department_id
        ORDER BY sc.generated_at DESC LIMIT 1
      )
      AND sa.date=NEW.duty_date
      AND EXISTS (SELECT 1 FROM staff s WHERE s.id=sa.staff_id AND s.active=1)
      AND sa.shift_code NOT IN ('O','L','PL','ML','SL','T')
      AND (
        (sa.coverage_department_id=NEW.target_department_id AND sa.coverage_shift_code=NEW.shift_code)
        OR (sa.coverage_department_id IS NULL AND sa.shift_code=NEW.shift_code)
      )
      AND NOT EXISTS (
        SELECT 1 FROM leave_requests l
        WHERE l.staff_id=sa.staff_id AND l.date=sa.date AND l.status IN ('pending','approved')
      )
    )
    +
    (
      SELECT COUNT(*) FROM workforce_relief_assignments r
      WHERE r.target_department_id=NEW.target_department_id
        AND r.duty_date=NEW.duty_date AND r.shift_code=NEW.shift_code
        AND r.status IN ('pending','approved')
        AND EXISTS (SELECT 1 FROM staff s WHERE s.id=r.staff_id AND s.active=1)
        AND NOT EXISTS (
          SELECT 1 FROM shift_assignments sa
          WHERE sa.schedule_id=(
            SELECT sc.id FROM schedules sc
            WHERE sc.month=substr(NEW.duty_date,1,7) AND sc.department_id=NEW.target_department_id
            ORDER BY sc.generated_at DESC LIMIT 1
          )
          AND sa.staff_id=r.staff_id AND sa.date=r.duty_date
          AND sa.coverage_department_id=r.target_department_id
          AND sa.coverage_shift_code=r.shift_code
        )
    )
    >= (
      SELECT CASE WHEN NEW.shift_code=d.day_code THEN d.day_min ELSE d.night_min END
      FROM departments d WHERE d.id=NEW.target_department_id
    )
    THEN RAISE(ABORT, 'No uncovered minimum remains for this relief request') END;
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
      WHERE sa.schedule_id=(
        SELECT sc.id FROM schedules sc
        WHERE sc.month=substr(NEW.duty_date,1,7) AND sc.department_id=NEW.target_department_id
        ORDER BY sc.generated_at DESC LIMIT 1
      )
      AND sa.date=NEW.duty_date
      AND EXISTS (SELECT 1 FROM staff s WHERE s.id=sa.staff_id AND s.active=1)
      AND sa.shift_code NOT IN ('O','L','PL','ML','SL','T')
      AND (
        (sa.coverage_department_id=NEW.target_department_id AND sa.coverage_shift_code=NEW.shift_code)
        OR (sa.coverage_department_id IS NULL AND sa.shift_code=NEW.shift_code)
      )
      AND NOT EXISTS (
        SELECT 1 FROM leave_requests l
        WHERE l.staff_id=sa.staff_id AND l.date=sa.date AND l.status IN ('pending','approved')
      )
    )
    +
    (
      SELECT COUNT(*) FROM workforce_relief_assignments r
      WHERE r.id<>OLD.id
        AND r.target_department_id=NEW.target_department_id
        AND r.duty_date=NEW.duty_date AND r.shift_code=NEW.shift_code
        AND r.status IN ('pending','approved')
        AND EXISTS (SELECT 1 FROM staff s WHERE s.id=r.staff_id AND s.active=1)
        AND NOT EXISTS (
          SELECT 1 FROM shift_assignments sa
          WHERE sa.schedule_id=(
            SELECT sc.id FROM schedules sc
            WHERE sc.month=substr(NEW.duty_date,1,7) AND sc.department_id=NEW.target_department_id
            ORDER BY sc.generated_at DESC LIMIT 1
          )
          AND sa.staff_id=r.staff_id AND sa.date=r.duty_date
          AND sa.coverage_department_id=r.target_department_id
          AND sa.coverage_shift_code=r.shift_code
        )
    )
    >= (
      SELECT CASE WHEN NEW.shift_code=d.day_code THEN d.day_min ELSE d.night_min END
      FROM departments d WHERE d.id=NEW.target_department_id
    )
    THEN RAISE(ABORT, 'No uncovered minimum remains for this relief approval') END;
END;


-- Deactivating a person must not remove the last required controller from a
-- published day/night shift. HR must arrange relief and publish a replacement
-- roster before ending an assigned controller's active status.
CREATE TRIGGER trg_staff_deactivation_published_minimum
BEFORE UPDATE OF active ON staff
WHEN OLD.active=1 AND NEW.active=0
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1
    FROM shift_assignments subject
    JOIN schedules sc ON sc.id=subject.schedule_id
    JOIN departments dep ON dep.id=sc.department_id AND dep.operational_team=1
    WHERE subject.staff_id=OLD.id
      AND sc.status='published'
      AND sc.id=(
        SELECT latest.id FROM schedules latest
        WHERE latest.month=sc.month AND latest.department_id=sc.department_id
          AND latest.status='published'
        ORDER BY latest.generated_at DESC LIMIT 1
      )
      AND COALESCE(subject.coverage_department_id,sc.department_id)=sc.department_id
      AND subject.shift_code NOT IN ('O','L','PL','ML','SL','T')
      AND (
        (COALESCE(subject.coverage_shift_code,subject.shift_code)=dep.day_code
          AND (SELECT COUNT(DISTINCT sa.staff_id)
               FROM shift_assignments sa
               JOIN staff st ON st.id=sa.staff_id AND st.active=1
               WHERE sa.schedule_id=sc.id AND sa.date=subject.date
                 AND sa.staff_id<>OLD.id
                 AND COALESCE(sa.coverage_department_id,sc.department_id)=sc.department_id
                 AND COALESCE(sa.coverage_shift_code,sa.shift_code)=dep.day_code
                 AND sa.shift_code NOT IN ('O','L','PL','ML','SL','T')
                 AND NOT EXISTS (
                   SELECT 1 FROM leave_requests lr
                   WHERE lr.staff_id=sa.staff_id AND lr.date=sa.date AND lr.status='approved'
                 )
          ) < dep.day_min)
        OR
        (COALESCE(subject.coverage_shift_code,subject.shift_code)=dep.night_code
          AND (SELECT COUNT(DISTINCT sa.staff_id)
               FROM shift_assignments sa
               JOIN staff st ON st.id=sa.staff_id AND st.active=1
               WHERE sa.schedule_id=sc.id AND sa.date=subject.date
                 AND sa.staff_id<>OLD.id
                 AND COALESCE(sa.coverage_department_id,sc.department_id)=sc.department_id
                 AND COALESCE(sa.coverage_shift_code,sa.shift_code)=dep.night_code
                 AND sa.shift_code NOT IN ('O','L','PL','ML','SL','T')
                 AND NOT EXISTS (
                   SELECT 1 FROM leave_requests lr
                   WHERE lr.staff_id=sa.staff_id AND lr.date=sa.date AND lr.status='approved'
                 )
          ) < dep.night_min)
      )
  )
  THEN RAISE(ABORT, 'Deactivation would reduce a published shift below its mandatory staffing minimum') END;
END;
