-- 0014_patick_isoc_day_relief_qualification.sql
-- Keep the two named Duty Ops Managers symmetric for cross-desk relief.
-- Patrick remains an SCE-home manager; this does not add him to routine ISOC staffing.

INSERT INTO staff_department_qualifications
  (staff_id,department_id,can_day,can_night,priority,effective_from,approval_note,relief_only)
SELECT s.id,'ISOC',1,0,20,'2026-12-01',
       'Duty Ops Manager; ISOC day relief only through separately approved off-cycle shortage deployment',1
FROM staff s
WHERE s.id='patrick'
ON CONFLICT(staff_id,department_id,effective_from) DO UPDATE SET
  can_day=1,
  can_night=0,
  priority=20,
  approval_note=excluded.approval_note,
  relief_only=1;
