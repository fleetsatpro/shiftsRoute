-- 0016_rephase_sce_for_recovery_safe_relief.sql
-- Shift the four SCE cycles by a common two-day phase while preserving 1 DC
-- and 1 NC core controller every day. Chebet's 23 December DC is now the
-- fifth and final day of her 19–23 December block, followed by five full
-- recovery days (24–28 December), so the manager-relief test does not break
-- her rest interval or cause avoidable gaps on 24–25 December.

UPDATE workforce_rotation_patterns SET cycle_codes_json='["DC","DC","DC","O","O","O","O","O","NC","NC","NC","NC","NC","O","O","O","O","O","DC","DC"]' WHERE id='rest-2026-12-chebet' AND staff_id='chebet' AND department_id='SCE' AND effective_from='2026-12-01';
UPDATE workforce_rotation_patterns SET cycle_codes_json='["O","O","O","DC","DC","DC","DC","DC","O","O","O","O","O","NC","NC","NC","NC","NC","O","O"]' WHERE id='rest-2026-12-griffin' AND staff_id='griffin' AND department_id='SCE' AND effective_from='2026-12-01';
UPDATE workforce_rotation_patterns SET cycle_codes_json='["NC","NC","NC","O","O","O","O","O","DC","DC","DC","DC","DC","O","O","O","O","O","NC","NC"]' WHERE id='rest-2026-12-moreen' AND staff_id='moreen' AND department_id='SCE' AND effective_from='2026-12-01';
UPDATE workforce_rotation_patterns SET cycle_codes_json='["O","O","O","NC","NC","NC","NC","NC","O","O","O","O","O","DC","DC","DC","DC","DC","O","O"]' WHERE id='rest-2026-12-murad' AND staff_id='murad' AND department_id='SCE' AND effective_from='2026-12-01';
