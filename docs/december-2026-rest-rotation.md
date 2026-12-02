# Fatigue-aware roster and Duty Ops rotation

## Effective date and purpose

The proposed change effective 1 December 2026 replaces scattered single-day assignments with stable work blocks and meaningful recovery blocks. It addresses the staff feedback that the previous grid did not leave enough time to reset.

## Roster rules

- A work block remains on one shift type: day or night. A day block does not switch directly into a night block, or vice versa.
- Maximum five consecutive workdays.
- At least four complete calendar days off between work blocks. The proposed cycles use four- or five-day recovery blocks.
- Pending and approved leave remain absences. A rotation workday never overrides leave. Any resulting shortage remains visible and blocks publication until properly covered.
- Existing daily staffing floors are unchanged: ISOC 3 day / 3 night; SCE 2 day / 1 night.
- Relief is a real additional workday across the employee's whole timeline, not a separate per-desk counter. It must be qualified, approved, tied to the actual shortage and recorded target shift, and preserve the recovery rule.

## Core controller rotations

### ISOC

Eleven independent controllers are staggered on an 18-day cycle. Ten use 5 day shifts / 4 days off / 5 night shifts / 4 days off. One uses 4 day shifts / 5 days off / 4 night shifts / 5 days off. The phases are set to maintain exactly three day and three night controllers every date.

Wayne is excluded from the independent ISOC headcount because his role is Technical Assistant.

### SCE

Four core controllers are staggered on a 20-day cycle: 5 day shifts / 5 off / 5 night shifts / 5 off. The phases maintain one core day and one core night controller every date. The single primary Duty Ops Manager covers the second day position, preserving the SCE 2 day / 1 night floor.

## Duty Ops Managers

Hilda and Patrick are the two named Duty Ops Managers for this rota. Their work is day-shift only. The complementary 36-day patterns give Hilda `DDDDOOOODDDDDOOOOODDDDDOOOODDDDOOOOO` (`D` = primary manager day, `O` = off); Patrick has the complement. Each therefore works alternating four- and five-day blocks with four- and five-day recovery blocks, and exactly one is on primary manager duty each date.

A second manager may appear on the same day shift only as an explicitly approved reliever. The relief process must establish:
1. the other named manager is the primary manager for that date (or their primary assignment is marked uncovered because of leave / a qualification exception);
2. the reliever is on an off-cycle date and has completed at least four full recovery days;
3. the receiving desk has a verified staffing shortage and the reliever has an effective target-desk day qualification; and
4. the reliever still has at least four full days off after the relief shift, without exceeding five consecutive workdays or breaking the next planned work block.

A manager cannot be manually placed on a recovery day as primary Duty Ops. If the scheduled manager has pending or approved leave, their primary slot is shown as uncovered. A second manager can fill an actual shortage only through the separately audited relief workflow.

The existing Mukasa account and management role are preserved. Mukasa is not part of the named Hilda/Patrick two-person cycle.

## Technical support roles

- Wayne remains Technical Assistant and is never counted as an ordinary operational controller. He may only be deployed as an explicitly approved, cross-desk reliever when the receiving desk has a verified shortage and his effective qualification matches. Any night deployment additionally requires a separate approved date-specific exception.
- Nehemiah is identified as Lead Technical, but no Nehemiah employee identity exists in the current production staff table. No account, department or permission is invented. His staff identity and department must be confirmed before adding the designation. He is not included in independent controller counts.

## Enforcement

The minimum full recovery days are stored in HR shift policy and enforced by the monthly solver, fixed rotation assignments, manual roster edits, shift-swap approval and cross-desk relief approval. The existing 11-hour rest target is retained separately but remains informational until actual shift start/end times are configured. The full calendar-day recovery interval is the rule enforced by this change.

The Duty Ops rota is generated from effective-dated manager patterns, takes pending and approved leave into account, and writes an audit record per date. SCE schedule generation refreshes the manager rota before calculating coverage. No change lowers a department's existing floor.

## Rollout boundary

Migration `0009_fatigue_aware_roster_rotation.sql` adds the full-day recovery setting, manager designations and initial staggered rotations. Migration `0010_manager_home_desk_relief.sql` supports approved same-desk SCE day relief by the off-duty named manager. Migration `0011_balanced_duty_ops_relief_cycle.sql` sets a complementary 36-day manager pattern with one eligible relief date per manager per cycle. It must pass worker, D1 integration, desktop and mobile browser checks before release. This proposed change does not itself authorize a production migration, publication of a new live schedule or a production deployment.


Migration `0012_relief_shortage_leave_accounting.sql` aligns database capacity guards with leave-aware shortage calculations, so an absent worker's roster row cannot falsely satisfy a staffing minimum. Migration `0013_normalize_sce_rotation_codes.sql` corrects the SCE cycles to use its desk-native `DC`/`NC` shift codes rather than ISOC's `D`/`N`.


Migration `0014_patrick_isoc_day_relief_qualification.sql` adds Patrick's day-only, relief-only ISOC qualification so the Hilda/Patrick manager pair can cover a verified day shortage on either desk without entering the normal controller pool.


Migration `0015_duty_ops_coverage_metadata_guard.sql` allows primary Duty Ops cover to persist its receiving desk and shift metadata while retaining a separate exact-match check against the named manager's Duty Ops rota assignment.


Migration `0016_rephase_sce_for_recovery_safe_relief.sql` rephases the four SCE controller rotations together, preserving exactly one core `DC` and one core `NC` each day while making Chebet's 23 December assignment the final day of a work block followed by five full days off. This lets the 23 December second-manager relief scenario be tested without a work-block interruption.


Migration `0017_relief_target_shift_code_integrity.sql` enforces each receiving desk's day/night shift codes at the D1 insert and update boundaries, mirroring Worker validation and preventing direct SQL from changing SCE `DC`/`NC` relief into ISOC `D`/`N` codes.


Migration `0018_relief_update_requires_receiving_roster.sql` prevents pending or approved relief records from being moved to a date/desk without an already-generated receiving roster for that month, matching the insert-time and Worker safeguards.

Training markers are treated as work activities for fatigue calculations. The Worker rejects a marker that would consume a required four-day recovery block, exceed the consecutive-day cap, or create an unsafe day/night transition. Training is never counted as independent desk coverage.
