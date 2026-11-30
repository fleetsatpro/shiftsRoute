# Controlled production release — authenticated ShiftsRoute public origin

This commit authorizes the guarded release workflow to repair the public-host
bridge after the SCE/ISOC staffing-floor migration has already been applied.

Required sequence:
1. Verify the Primary-account Cloudflare token and account identity before
   generating or writing any production secret.
2. Generate a one-time high-entropy origin credential in the ephemeral runner.
3. Install the same secret as `SHIFTSROUTE_ORIGIN_SECRET` on the production
   `shiftsroutes` Worker in Shifts Cflr and `shiftsroute-public-router` in
   the Primary account.
4. Deploy the authenticated origin Worker and the public-host bridge.
5. Confirm direct workers.dev requests are rejected.
6. Verify both public portals return healthy JSON from `/api/health`.

A completed run is required as proof of production success. A token preflight
failure must stop the release before secret or Worker writes.
