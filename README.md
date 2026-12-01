# ROC Shift Scheduler — Production Build

Serverless schedule generator for **ISOC** and **SCE/SCM Desk**, built on
Cloudflare Workers + D1.

---

## Current rollout — 1 December 2026

The non-negotiable coverage-floor release is live. PR #6 was merged into
`main`, migration `0008_non_negotiable_minimum_coverage.sql` was applied once to
production D1 `raw-ter-shift`, and both production Workers were deployed. The live
database migration ledger currently records migrations `0001`–`0008`.

The 0008 release's final health probe initially received HTTP 403 because it did not
send the browser-style User-Agent accepted by the public edge. The separate
cross-account origin-gate validation subsequently used that User-Agent successfully;
the guarded 0018 release workflow now uses the same request header for both portals.

Production Workers `routesa` and `shiftsroutes` run in the Shifts Cflr account and
bind to the production D1 database. Their current production deployments remain at
100% traffic. The public hostnames `wsishifts.sonalit.com` and
`rocshift.sonalit.com` are routed in the Primary account through
`shiftsroute-public-router`, which forwards to the production `shiftsroutes`
Worker. See `wrangler.public-router.toml` and `public-router/worker.js`.

The upstream `shiftsroutes` Worker has its `workers.dev` endpoint enabled for this
cross-account bridge; Preview URLs remain disabled. The original domain records and
Worker Domain attachments remain in the Primary account, with the explicit Worker
routes taking precedence. The one-time bootstrap secret was preserved; the production
`initial_admin_enrolled` latch is already claimed.

PR #8 proposes migrations `0009`–`0018` for fatigue-aware rotations, manager relief,
and stronger D1 integrity guards. They have passed isolated D1/Worker and desktop/mobile
browser validation but are **not applied to production**. Their production rollout is
separately guarded by the exact commit prefix
`release(production): shiftsRoute 0018`.

## What's new (production build)

### Bug fixes

| # | Description |
|---|-------------|
| 1 | **Solver: month-boundary rest rule broken** — `canAssign()` compared shift *type strings* (`'night'`) against actual shift *codes* (`'N'`, `'NC'`), so the Night→Day rest rule was never enforced across month boundaries. Fixed in `solver.js`. |
| 2 | **Wrong schedule loaded on dept switch** — `GET /api/schedules` had no department filter, so switching from ISOC to SCE returned the most-recently-generated schedule regardless of department. Fixed: `?department=` query param now honoured. |
| 3 | **Coverage warning banner never showed** — the frontend checked `notes.includes('warning')` on a string that starts with `"Warnings:"` — case mismatch. Fixed to parse properly. |
| 4 | **Grid cell click reloaded entire schedule** — caused full re-render and scroll-jump on every cell edit. Fixed: optimistic UI update + background data sync, no re-render. |
| 5 | **`/api/schedules/:id/mine` 500 on missing schedule** — now returns 404 cleanly. |
| 6 | **Assignment patch didn't verify row exists** — now returns 404 if the assignment isn't found. |
| 7 | **`exportBtn` could be clicked with no schedule** — now guarded with a toast. |
| 8 | **Stack traces leaked to clients in production** — `index.js` now only exposes `stack` when `env.ENVIRONMENT === 'development'`. |
| 9 | **`alert()` used throughout** — replaced with a non-blocking toast notification system. |
| 10 | **Non-admins couldn't see their own leave** — `GET /api/leave` now allows staff to fetch their own leave without admin role. |

### New features

| Feature | Where |
|---------|-------|
| **PIN reset (admin)** | Admin → Staff Manager → Reset PIN. Clears `pin_set` flag + invalidates sessions. New API: `POST /api/auth/reset-pin` |
| **Staff Manager UI** | Add staff, change roles (admin↔staff), deactivate accounts. New APIs: `PATCH /api/staff/:id`, `DELETE /api/staff/:id` |
| **Shift swap requests** | Staff can request a shift swap with a colleague; admins approve or reject. New table: `swap_requests`. New APIs: `GET/POST /api/swap-requests`, `PATCH/DELETE /api/swap-requests/:id` |
| **"My Leave" tab** | Staff can see their own leave for the selected month without needing admin access. |
| **Coverage summary row** | A compact day-by-day coverage count bar above the grid, colour-coded green/red against minimums. |
| **My schedule filter** | "All days / Working only / Days off" chips on the My Schedule tab. |
| **Toast system** | Replaces all `alert()` calls with non-blocking bottom-right toasts. |
| **Loading overlay** | Full-screen spinner with status text during generate/load operations. |
| **Keyboard shortcuts** | `Esc` closes modals; `Alt+1–6` switches tabs. |
| **Sidebar navigation** | Permanent left sidebar with role-gated sections (My Workspace vs Admin). |
| **Optimistic cell edits** | Grid cells update instantly on click; rollback on API failure. |
| **Health endpoint** | `GET /api/health` — useful for uptime monitoring. |
| **`department_id` on schedules** | Migration `0003_prod.sql` adds this column so dept-filtered queries work. |
| **Role-based department lock** | Staff are locked to their own department; admins can switch freely. |
| **Typed roster codes** | D/N for ISOC, DC/NC for SCE/SCM, plus O, L, PL, ML, SL, T and FSA as distinct states. |
| **Shortage-only cross-desk relief** | A date-bound, reasoned request requires a real baseline shortage and approval by a different DOM/admin. |
| **Field Supervisor coverage** | FSA displays the Field Supervisor deployment while preserving the receiving desk and shift code. |
| **Effective rotations** | HR can configure anchored, date-effective shift cycles which the solver preserves. |
| **Personal cross-desk roster** | Staff can see approved relief and receiving-desk details without access to the full receiving-team roster. |

---

## Setup

### 1. Install Wrangler

```
npm install -g wrangler
wrangler login
```

### 2. D1 databases and deployment targets

The existing production database is **`raw-ter-shift`**. Its ID is configured in
`wrangler.toml`; do not create a replacement database or substitute an ID from
another Cloudflare account.

The shared non-production database is **`raw-ter-shift-preview`**. The
`routesa` and `shiftsroutes` preview configurations bind to this database.
Its ledger is separate from production and must be inspected before applying
migrations. It is a legacy preview target; do not assume it contains the full
current workforce schema.

Pull-request validation uses the dedicated synthetic-only database
**`raw-ter-shift-pr1-e2e`** through `wrangler.routesa.e2e-preview.toml`.
That database is separate from both production and the shared preview database.
The hosted Worker/D1 browser job applies the ordered migrations, seeds only
synthetic accounts, deploys an isolated preview Worker, and tests desktop and
mobile workspaces. The tested PR branch has migrations `0001`–`0018` applied
to this dedicated E2E database. Production D1 currently has only `0001`–`0008`.

Non-production Workers Builds upload unpublished branch versions using
`wrangler.routesa.preview.toml` or `wrangler.shiftsroutes.preview.toml`.
These versions bind to the shared preview database and disable Workers.dev and
version-preview URLs. The branch build command uploads a version without
deploying it to production traffic.

The default-branch workflow runs CI on pushes. Its production-release job proceeds
only for the explicit release commit message prefix
`release(production): shiftsRoute 0018`. Ordinary merge, documentation or
maintenance commits do not trigger the production migration/deployment job.

### 3. Apply ordered migrations

```bash
# Local development
npm run db:migrate:local

# Isolated Cloudflare preview database
npm run db:migrate:preview

# Production — only after backup, schema review, and explicit release approval
npm run db:migrate:remote
```

The ordered migrations live in `migrations/`. Do not execute them out of order.
For a brand-new D1 database, apply all migrations in order. For an existing database
that was previously initialized with `wrangler d1 execute --file`, stop first:
inspect the live schema and Wrangler's `d1_migrations` history, back up the database,
and reconcile the baseline before using `migrations apply`. Do not replay 0001–0003
against populated tables. The repository cannot determine whether a remote database
has already had those SQL files applied.
Migration 0004 adds one-time enrollment, salted PBKDF2 PIN storage and login
throttling. Migration 0005 adds the original seeded account. Migration 0006 adds
the data-driven workforce roles, qualifications, shift policies and Duty Ops rota.
Migration 0007 (in PR #5) adds typed leave/trainee/FSA semantics, effective
relief-only qualifications, audited shortage-bound cross-desk deployments,
personal cross-desk roster data and workforce rotation support. Migration 0008
(in PR #6) enforces the non-negotiable ISOC and SCE daily staffing floors and
blocks publication or absence changes that would leave a published shift below
its required minimum.

PR #8 adds migrations 0009–0018 for full-day recovery policy, anchored ISOC/SCE
rotations, Duty Ops manager cycles, leave-aware relief capacity and database
guards for relief metadata and retargeting. These migrations are validated in
the dedicated E2E D1 database only; they are **pending production release**.

Production D1 `raw-ter-shift` has migrations 0001–0008 recorded. Migration 0008
is already applied; never replay earlier migrations against populated
production tables.

Set the Worker secret `INITIAL_ADMIN_ENROLLMENT_SECRET` before first use. Use a
long random secret (at least 32 random bytes) and deliver it securely to the
initial admin only. Admins issue one-time enrollment codes when resetting staff
PINs; codes are displayed once and must be shared privately.

### 4. Dev

```
wrangler dev
```

### 5. Deploy

```
wrangler deploy
```

---

## Admin workflow

1. Pick **Department** and **Month** from the controls bar.
2. In **Leave Manager**, add any locked leave days before generating.
3. Click **Generate** → the solver fills the roster.
4. Review the **Team Grid** — coverage warnings appear in the red banner;
   the coverage row shows day/night headcounts per day.
5. Use typed leave (PL/ML/SL or general L), training (T), and the effective
   rotation controls where required. These states remain distinct from Off.
6. For cross-desk relief, generate the receiving desk's baseline first. A request
   is accepted only when the selected day/night minimum has a real shortfall;
   a different authorized reviewer must approve it.
7. Re-generate the affected home and receiving desk drafts, review the coverage
   warnings and the relief metadata, then publish only after the schedule is
   operationally verified.
8. Use **Export CSV** to download the schedule for printing.

### PIN management

If a staff member forgets their PIN: **Staff Manager → Reset PIN**. This clears
their PIN and signs them out everywhere. They'll set a new PIN on next login.

### Shift swaps

Staff submit swap requests from the **Shift Swaps** tab. Admins see all pending
requests and approve or reject them from the same tab.

---

## API reference

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/api/health` | none | Health check |
| GET | `/api/auth/people` | none | Staff list for login picker |
| POST | `/api/auth/set-pin` | none | First-time PIN setup |
| POST | `/api/auth/login` | none | Sign in |
| POST | `/api/auth/logout` | session | Sign out |
| GET | `/api/auth/me` | session | Current user |
| POST | `/api/auth/reset-pin` | **admin** | Clear another staff member's PIN |
| GET | `/api/departments` | session | List departments |
| GET | `/api/staff` | session | List staff (optional `?department=`) |
| POST | `/api/staff` | **admin** | Add staff |
| GET | `/api/staff/:id` | session | Single staff record |
| PATCH | `/api/staff/:id` | **admin** | Update name / role |
| DELETE | `/api/staff/:id` | **admin** | Deactivate staff |
| GET | `/api/leave` | session | Leave (staff: own only; admin: all) |
| POST | `/api/leave` | **admin** | Add leave |
| DELETE | `/api/leave/:id` | **admin** | Remove leave |
| GET | `/api/swap-requests` | session | List swap requests |
| POST | `/api/swap-requests` | session | Submit swap request |
| PATCH | `/api/swap-requests/:id` | **admin** | Approve / reject |
| DELETE | `/api/swap-requests/:id` | session | Cancel (own request) |
| POST | `/api/schedules/generate` | **admin** | Generate schedule |
| GET | `/api/schedules` | session | List schedules (`?month=`, `?department=`) |
| GET | `/api/schedules/:id` | session | Schedule + assignments |
| GET | `/api/schedules/:id/mine` | session | My shifts + co-workers for a desk-qualified roster |
| GET | `/api/workforce/my-roster?month=` | session | Personal roster, including approved cross-desk relief |
| GET/POST | `/api/workforce/relief-assignments` | DOM/admin | Request/list shortage-bound relief |
| PATCH | `/api/workforce/relief-assignments/:id` | DOM/admin | Independently approve/reject relief |
| GET/POST | `/api/workforce/staff-markers` | HR/DOM/admin | Record/list supervised trainee assignments |
| GET/POST | `/api/workforce/rotation-patterns` | HR/DOM/admin | Manage anchored employee rotations |
| PATCH | `/api/schedules/:id/assignment` | **admin** | Manual override |
| POST | `/api/schedules/:id/publish` | **admin** | Publish |
| GET | `/api/schedules/:id/export` | session | Download CSV |

## Security and release notes

- The Worker source is `index.js`; static assets are served from `public/`.
  Wrangler configuration points to these committed paths.
- Non-admin staff receive only their own department's roster, schedule details
  and CSV exports. Authorization is enforced by the Worker, not only the UI.
- Published schedules are immutable. Corrections require a new draft version.
- Approving a swap applies both assignment changes to the latest editable draft
  and updates the request status together.
- New PINs are exactly six digits, PBKDF2-derived with a per-user random salt.
  Legacy PIN hashes are upgraded after successful authentication.
- Session cookies are random 256-bit secrets; only SHA-256 verifiers are stored
  in D1. Sessions expire after seven days and are invalidated on PIN reset.
- Failed PIN attempts are throttled per staff identifier and Cloudflare-observed
  client IP. Raw IP addresses are not stored in the attempts table.
- The old v2 ZIP was removed from the current branch because it contained
  unauthenticated API routes. It must not be deployed or restored without a
  complete authentication and authorization implementation.
- `npm test` runs the solver regression suite. CI checks JavaScript syntax and
  solver invariants. A green CI run is required before merge.
- Non-production Workers Builds upload unpublished versions to `routesa` and
  `shiftsroutes`; PR Worker/D1 acceptance uses a separate synthetic-only
  database. Branch builds do not receive production D1 bindings or route traffic.
- Production D1 `raw-ter-shift` has migrations 0001–0008 applied.
- Production releases are authorized only by the dedicated exact-commit guard.
  The 0008 pre-migration SQL backup is retained as a GitHub Actions artifact.
  The guarded 0018 workflow is prepared to retain a new 90-day pre-migration
  backup before applying migrations 0009–0018 and deploying either Worker.
- `shiftsroute-public-router` in the Primary account routes both public hostnames
  to the Shifts Cflr production Worker; its source and Wrangler route configuration
  are tracked in this repository.

## Required environment configuration

| Variable | Purpose |
|---|---|
| `INITIAL_ADMIN_ENROLLMENT_SECRET` | One-time bootstrap for the initial admin account; store as a Worker secret only |
| `ENVIRONMENT` | Set to `production` in production; stack traces remain hidden |
| Production D1 | Existing `raw-ter-shift` database, configured in `wrangler.toml` |
| Preview D1 | Isolated `raw-ter-shift-preview` database, configured in the two preview Wrangler files |
