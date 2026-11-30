-- 0017_relief_target_shift_code_integrity.sql
-- D1 must independently reject a relief shift code that belongs to another desk.
-- The Worker already validates this against departments.day_code/night_code;
-- these triggers make the same rule hold for direct SQL writes and later edits.

CREATE TRIGGER trg_relief_target_shift_code_insert
BEFORE INSERT ON workforce_relief_assignments
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM departments d
    WHERE d.id=NEW.target_department_id
      AND NEW.shift_code IN (d.day_code,d.night_code)
  ) THEN RAISE(ABORT, 'Relief shift code does not belong to the receiving desk') END;

  SELECT CASE WHEN NEW.display_code NOT IN (NEW.shift_code,'FSA')
    THEN RAISE(ABORT, 'Relief display code must match the receiving shift or be authorised FSA') END;
END;

CREATE TRIGGER trg_relief_target_shift_code_update
BEFORE UPDATE OF target_department_id,shift_code,display_code ON workforce_relief_assignments
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM departments d
    WHERE d.id=NEW.target_department_id
      AND NEW.shift_code IN (d.day_code,d.night_code)
  ) THEN RAISE(ABORT, 'Relief shift code does not belong to the receiving desk') END;

  SELECT CASE WHEN NEW.display_code NOT IN (NEW.shift_code,'FSA')
    THEN RAISE(ABORT, 'Relief display code must match the receiving shift or be authorised FSA') END;
END;
