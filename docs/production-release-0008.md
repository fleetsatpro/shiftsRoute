# Controlled production release — migration 0008

This commit is the explicit production release marker for the non-negotiable
operational staffing floors in shiftsRoute.

## Enforced minimums

- ISOC: at least 3 independent qualified controllers on day (D) and 3 on night (N), every calendar day.
- SCE/SCM: at least 2 independent qualified controllers on day (DC) and 1 on night (NC), every calendar day.

## Release sequence

The guarded GitHub Actions production job must:

1. Confirm migration 0008 is the only pending migration on the production D1 database.
2. Export the production D1 database and retain the SQL backup as a 90-day workflow artifact before any schema write.
3. Apply migration 0008 and verify the migration ledger, department floors, and all thirteen coverage protection triggers.
4. Deploy the merged release source to the production `routesa` and `shiftsroutes` Workers.
5. Smoke-test `/api/health` through both public hostnames: `wsishifts.sonalit.com` and `rocshift.sonalit.com`.

This file records the approved scope and release gate. Production completion is
established only by a successful production-release job and post-deployment
verification, not by this marker commit alone.
