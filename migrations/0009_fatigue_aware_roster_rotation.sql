-- Fatigue-aware 4-day recovery policy and December 2026 staggered roster patterns.
ALTER TABLE staff_shift_policies ADD COLUMN min_recovery_days INTEGER NOT NULL DEFAULT 4 CHECK (min_recovery_days BETWEEN 0 AND 7);

-- Patrick becomes the second named Duty Ops Manager. Preserve Mukasa's separate account.
UPDATE staff SET role='duty_ops_manager' WHERE id='patrick';
INSERT INTO workforce_staff_designations (staff_id,designation,relief_capable,updated_by,updated_at) VALUES
('hilda','Duty Ops Manager',0,'griffin',CURRENT_TIMESTAMP),('patrick','Duty Ops Manager',0,'griffin',CURRENT_TIMESTAMP)
ON CONFLICT(staff_id) DO UPDATE SET designation=excluded.designation,relief_capable=0,updated_by=excluded.updated_by,updated_at=excluded.updated_at;

UPDATE staff_shift_policies SET min_recovery_days=4,max_consecutive_days=5 WHERE staff_id IN (SELECT id FROM staff WHERE active=1 AND department_id IN ('ISOC','SCE')) OR staff_id IN ('hilda','patrick');
UPDATE staff_shift_policies SET night_mode='prohibited',min_recovery_days=4,max_consecutive_days=5,effective_from='2026-12-01',updated_by='griffin',updated_at=CURRENT_TIMESTAMP WHERE staff_id IN ('hilda','patrick');
UPDATE staff_shift_policies SET night_mode='exception_only',min_recovery_days=4,max_consecutive_days=5,effective_from='2026-12-01',updated_by='griffin',updated_at=CURRENT_TIMESTAMP WHERE staff_id='wayne';

-- Hilda: ISOC day-only primary; SCE day-only cross-desk relief only.
UPDATE staff_department_qualifications SET can_day=1,can_night=0,relief_only=0 WHERE staff_id='hilda' AND department_id='ISOC' AND effective_to IS NULL;
UPDATE staff_department_qualifications SET can_day=1,can_night=0,relief_only=1,priority=20,approval_note='Duty Ops Manager; SCE day relief only by separately approved shortage deployment' WHERE staff_id='hilda' AND department_id='SCE' AND effective_to IS NULL;
-- Patrick: SCE day-only primary; ISOC day-only cross-desk relief only.
UPDATE staff_department_qualifications SET can_day=1,can_night=0,relief_only=0 WHERE staff_id='patrick' AND department_id='SCE' AND effective_to IS NULL;
UPDATE staff_department_qualifications SET can_day=1,can_night=0,relief_only=1,priority=20,approval_note='Duty Ops Manager; ISOC day relief only by separately approved shortage deployment' WHERE staff_id='patrick' AND department_id='ISOC' AND effective_to IS NULL;
-- Wayne remains Technical Assistant, not a routine controller. SCE relief is day-qualified only; night requires a separately approved exception.
UPDATE staff_department_qualifications SET can_day=1,can_night=0,relief_only=0 WHERE staff_id='wayne' AND department_id='ISOC' AND effective_to IS NULL;
UPDATE staff_department_qualifications SET can_day=1,can_night=1,relief_only=1,priority=25,approval_note='Technical Assistant; cross-desk relief only by explicit approved shortage deployment; night requires separate approved exception' WHERE staff_id='wayne' AND department_id='SCE' AND effective_to IS NULL;

-- ISOC: 11 independent controllers, 18-day rotation. Ten 5D/4O/5N/4O; one 4D/5O/4N/5O.
-- Staggered phases deliver exactly 3 day and 3 night controllers each day.
INSERT OR REPLACE INTO workforce_rotation_patterns (id,staff_id,department_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('rest-2026-12-benson','benson','ISOC','2026-12-01',NULL,'2026-12-01','["O","O","D","D","D","D","D","O","O","O","O","N","N","N","N","N","O","O"]','griffin');
INSERT OR REPLACE INTO workforce_rotation_patterns (id,staff_id,department_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('rest-2026-12-cate','cate','ISOC','2026-12-01',NULL,'2026-12-01','["O","O","O","O","D","D","D","D","D","O","O","O","O","N","N","N","N","N"]','griffin');
INSERT OR REPLACE INTO workforce_rotation_patterns (id,staff_id,department_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('rest-2026-12-charles','charles','ISOC','2026-12-01',NULL,'2026-12-01','["N","O","O","O","O","D","D","D","D","D","O","O","O","O","N","N","N","N"]','griffin');
INSERT OR REPLACE INTO workforce_rotation_patterns (id,staff_id,department_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('rest-2026-12-daisy','daisy','ISOC','2026-12-01',NULL,'2026-12-01','["O","O","O","N","N","N","N","N","O","O","O","O","D","D","D","D","D","O"]','griffin');
INSERT OR REPLACE INTO workforce_rotation_patterns (id,staff_id,department_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('rest-2026-12-eugene','eugene','ISOC','2026-12-01',NULL,'2026-12-01','["O","O","O","O","N","N","N","N","N","O","O","O","O","D","D","D","D","D"]','griffin');
INSERT OR REPLACE INTO workforce_rotation_patterns (id,staff_id,department_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('rest-2026-12-joan','joan','ISOC','2026-12-01',NULL,'2026-12-01','["N","N","N","N","O","O","O","O","O","D","D","D","D","O","O","O","O","O"]','griffin');
INSERT OR REPLACE INTO workforce_rotation_patterns (id,staff_id,department_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('rest-2026-12-mercy-dorice','mercy-dorice','ISOC','2026-12-01',NULL,'2026-12-01','["D","D","D","D","D","O","O","O","O","N","N","N","N","N","O","O","O","O"]','griffin');
INSERT OR REPLACE INTO workforce_rotation_patterns (id,staff_id,department_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('rest-2026-12-oliera','oliera','ISOC','2026-12-01',NULL,'2026-12-01','["N","N","N","O","O","O","O","D","D","D","D","D","O","O","O","O","N","N"]','griffin');
INSERT OR REPLACE INTO workforce_rotation_patterns (id,staff_id,department_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('rest-2026-12-osewe','osewe','ISOC','2026-12-01',NULL,'2026-12-01','["O","N","N","N","N","N","O","O","O","O","D","D","D","D","D","O","O","O"]','griffin');
INSERT OR REPLACE INTO workforce_rotation_patterns (id,staff_id,department_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('rest-2026-12-stephen','stephen','ISOC','2026-12-01',NULL,'2026-12-01','["D","D","O","O","O","O","N","N","N","N","N","O","O","O","O","D","D","D"]','griffin');
INSERT OR REPLACE INTO workforce_rotation_patterns (id,staff_id,department_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('rest-2026-12-tabitha','tabitha','ISOC','2026-12-01',NULL,'2026-12-01','["D","D","D","D","O","O","O","O","N","N","N","N","N","O","O","O","O","D"]','griffin');

-- SCE: four core controllers, 20-day 5D/5O/5N/5O rotation. One core day + one core night daily.
INSERT OR REPLACE INTO workforce_rotation_patterns (id,staff_id,department_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('rest-2026-12-chebet','chebet','SCE','2026-12-01',NULL,'2026-12-01','["D","D","D","D","D","O","O","O","O","O","N","N","N","N","N","O","O","O","O","O"]','griffin');
INSERT OR REPLACE INTO workforce_rotation_patterns (id,staff_id,department_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('rest-2026-12-griffin','griffin','SCE','2026-12-01',NULL,'2026-12-01','["O","O","O","O","O","D","D","D","D","D","O","O","O","O","O","N","N","N","N","N"]','griffin');
INSERT OR REPLACE INTO workforce_rotation_patterns (id,staff_id,department_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('rest-2026-12-moreen','moreen','SCE','2026-12-01',NULL,'2026-12-01','["N","N","N","N","N","O","O","O","O","O","D","D","D","D","D","O","O","O","O","O"]','griffin');
INSERT OR REPLACE INTO workforce_rotation_patterns (id,staff_id,department_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('rest-2026-12-murad','murad','SCE','2026-12-01',NULL,'2026-12-01','["O","O","O","O","O","N","N","N","N","N","O","O","O","O","O","D","D","D","D","D"]','griffin');

-- Complementary 18-day Duty Ops cycle: one named manager on the day rota every day; 4/5 work and off blocks.
CREATE TABLE IF NOT EXISTS duty_ops_rotation_patterns (
 id TEXT PRIMARY KEY,
 manager_staff_id TEXT NOT NULL REFERENCES staff(id),
 effective_from TEXT NOT NULL,
 effective_to TEXT,
 anchor_date TEXT NOT NULL,
 cycle_codes_json TEXT NOT NULL CHECK (json_valid(cycle_codes_json) AND json_type(cycle_codes_json)='array' AND json_array_length(cycle_codes_json) BETWEEN 1 AND 42),
 created_by TEXT NOT NULL REFERENCES staff(id),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK (effective_to IS NULL OR effective_to>=effective_from),
 UNIQUE(manager_staff_id,effective_from)
);
INSERT OR REPLACE INTO duty_ops_rotation_patterns (id,manager_staff_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('duty-ops-hilda-2026-12','hilda','2026-12-01',NULL,'2026-11-29','["MD","MD","MD","MD","O","O","O","O","MD","MD","MD","MD","MD","O","O","O","O","O"]','griffin');
INSERT OR REPLACE INTO duty_ops_rotation_patterns (id,manager_staff_id,effective_from,effective_to,anchor_date,cycle_codes_json,created_by) VALUES ('duty-ops-patrick-2026-12','patrick','2026-12-01',NULL,'2026-11-29','["O","O","O","O","MD","MD","MD","MD","O","O","O","O","O","MD","MD","MD","MD","MD"]','griffin');

-- Nehemiah has no employee identity in the current staff table; provision only after confirming his department and account identity.