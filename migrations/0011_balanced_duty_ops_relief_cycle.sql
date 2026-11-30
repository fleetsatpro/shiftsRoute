-- 0011_balanced_duty_ops_relief_cycle.sql
-- Replace the initial 18-day Duty Ops cycles with complementary 36-day cycles.
-- Each manager receives one safe relief opportunity per 36 days: the final day
-- of a five-day off block immediately before a four-day primary block. Four full
-- recovery days precede relief; relief plus the next four primary days stays at five.

UPDATE duty_ops_rotation_patterns
SET cycle_codes_json='["MD","MD","MD","MD","O","O","O","O","MD","MD","MD","MD","MD","O","O","O","O","O","MD","MD","MD","MD","MD","O","O","O","O","MD","MD","MD","MD","O","O","O","O","O"]'
WHERE id='duty-ops-hilda-2026-12' AND manager_staff_id='hilda' AND effective_from='2026-12-01';

UPDATE duty_ops_rotation_patterns
SET cycle_codes_json='["O","O","O","O","MD","MD","MD","MD","O","O","O","O","O","MD","MD","MD","MD","MD","O","O","O","O","O","MD","MD","MD","MD","O","O","O","O","MD","MD","MD","MD","MD"]'
WHERE id='duty-ops-patrick-2026-12' AND manager_staff_id='patrick' AND effective_from='2026-12-01';
