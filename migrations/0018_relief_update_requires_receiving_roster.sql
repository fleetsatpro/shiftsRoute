-- 0018_relief_update_requires_receiving_roster.sql
-- A pending or approved relief record may not be retargeted to a date/month
-- unless the receiving desk has a generated baseline for that month.
-- This mirrors the insert-time prerequisite and prevents direct D1 mutation
-- from bypassing the Worker validation path.

CREATE TRIGGER trg_relief_update_requires_receiving_roster
BEFORE UPDATE OF duty_date,target_department_id ON workforce_relief_assignments
WHEN NEW.status IN ('pending','approved')
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM schedules sc
    WHERE sc.month=substr(NEW.duty_date,1,7)
      AND sc.department_id=NEW.target_department_id
  ) THEN RAISE(ABORT, 'Generate the receiving desk roster before requesting relief') END;
END;
