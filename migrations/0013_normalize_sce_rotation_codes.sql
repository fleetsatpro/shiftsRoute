-- 0013_normalize_sce_rotation_codes.sql
-- SCE/SCM uses DC and NC. Migration 0009 seeded its abstract pattern with
-- generic D/N symbols; normalize stored patterns to the receiving desk codes
-- before the schedule generator validates and applies them.

UPDATE workforce_rotation_patterns
SET cycle_codes_json = replace(replace(cycle_codes_json, '"D"', '"DC"'), '"N"', '"NC"')
WHERE department_id='SCE'
  AND id IN (
    'rest-2026-12-chebet',
    'rest-2026-12-griffin',
    'rest-2026-12-moreen',
    'rest-2026-12-murad'
  );
