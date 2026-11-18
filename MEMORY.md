# Project Memory — KPI Management System

Working directory: `D:\kpi` · Windows 10, PowerShell. Not a git repo yet.

## What this is
Role-based KRA/KPI management for Ananta Companies (HR & ICT pilot), built to **Enterprise SRS v1.1**.
Flow: HR controls KRA/KPI → Manager assigns tasks → Employee updates weekly → Manager verifies → HR audits → System calculates → Management reviews.

## Stack & ports
| Part | Stack | Port |
|------|-------|------|
| `backend/` | NestJS 12 · TypeORM 0.3 · PostgreSQL | **3006** |
| `frontend/` | Next.js 16 (App Router) · React 19 · Tailwind 4 · TanStack Query | **3005** |
| Dev DB | PostgreSQL 18 private cluster at `D:\kpi\.pgdata` | **5433** |

API base: `http://localhost:3006/api/v1` · Docs: `/api/docs` · Web: `http://localhost:3005`.

## Running it
- **One click**: `start-kpi.cmd` starts DB + API + web in their own windows (skips what's up). `stop-kpi.cmd` stops all three. Opens http://localhost:3005.
- The dev Postgres is **not a Windows service** — it stops on reboot/sleep. `start-kpi.cmd` brings it up; after an unclean stop it rejects connections for a few seconds while recovering.
- `.claude/launch.json` defines `kpi-api` and `kpi-web` for `preview_start`.
- **npm 10.9 crashes on install** here (`Cannot read properties of null (reading 'edgesOut')`) — use `npx npm@11 install` in `backend/`.
- Never run `nest build` in parallel with starting the API (it wipes `dist/`).
- **Shell**: PowerShell. Quoted exe paths need the `&` call operator.

## Demo accounts (after `seed:demo`)
Passwords come from `backend/.env` `SEED_*` values (don't use `#` in .env — starts a comment).
Super Admin uses `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`; everyone else uses `SEED_DEMO_PASSWORD`.

| Sign in as | Role |
|------------|------|
| `superadmin@kpi.local` | Super Admin |
| `hr.admin@kpi.local` | HR Admin |
| `ict.manager@kpi.local`, `hr.manager@kpi.local` | Department Manager |
| `director@kpi.local` | Manager (next level) |
| `arif@`, `mitu@`, `sabbir@`, `lamia@`, `rafiq@`, `sadia@kpi.local` | Employee |
| `ceo@kpi.local` | Management |

Demo data: one finalised cycle (Q3 2026, includes SRS 86.0 example for Arif) + one open cycle (Q4 2026).

## Reset to clean demo data
Stop the API, then in `backend/`:
```
node dist/database/cli.js db:reset
node dist/database/cli.js seed:demo   # ~8 s
```
`test/acceptance.mjs` needs that fresh seed and mutates data.

## Architecture — the parts worth remembering
- **API envelope**: success `{ data, meta? }`; errors `{ error: { statusCode, code, message, details? }, requestId }`. Every response carries `X-Request-Id`. All routes under `/api/v1`.
- **Sessions**: httpOnly cookie (short-lived access token + revocable server-side session), idle timeout, account lockout, bcrypt, CSRF header check, rate limiting, Helmet.
- **Scope**: roles + department scope enforced server-side on every route/report/export. Scope comes from the user's employee record — **never** from ids in the request.
- **Caching**: `common/cache.service.ts` — in-process cache for principal, settings, policies, library, master data, cycles, dashboards, reports; writes invalidate. Web adds TanStack Query. Hit rate on *System Health*. **To scale to multiple instances, re-implement `CacheService` over Redis** (callers don't change).
- **Append-only at the DB**: audit trail, verification decisions, HR audit actions, cycle snapshots, version history — triggers reject UPDATE/DELETE/TRUNCATE. Finalised evaluations are locked; reopening needs a reason and creates a new calculation run.
- **Calculation engine**: `modules/calculation/engine.ts`, formula `WA-1.0`, decimal arithmetic. Task score = weightage × verified achievement ÷ 100; overall = sum, rounded half-up to 1 dp. Carried-forward tasks score only progress beyond previous-cycle baseline.
- **Background jobs** (`modules/jobs`): reminders, missed-week flags, overdue tasks, deadline reminders, compliance refresh, housekeeping. Idempotent, advisory-locked, each run recorded on *System Health*.
- **Evidence storage**: server disk volume (not S3/MinIO). `StorageService` is the seam if that changes.

## Decisions baked in (ask before changing)
- **Dockerize later** — user wants the app finished first. Target: Docker Compose + Nginx on their own server.
- **API style**: versioned REST, standard envelope, server-side cache with invalidation + client query caching. Keep new endpoints/pages consistent — **don't pull from DB every time**.
- **SRS §11**: all 16 open HR decisions implemented as SRS recommended defaults; those marked *policy* are editable in HR → Scoring Policy (new change = new version; cycles keep the version they opened with).
- Only percentage higher-is-better KPIs are assignable (OI-14); other types stored but blocked.
- Transfers are effective-dated; tasks stay with their cycle and department at assignment (OI-6).
- Nothing is auto-deleted (OI-8).

## Useful commands (in `backend/`)
| Command | What |
|---------|------|
| `npm test` | Calculation-engine unit tests (AC-1 = 86.0, rounding, cross-cycle) |
| `npm run test:acceptance` | 62 end-to-end checks against a running, freshly seeded API (mutates data) |
| `npm run migration:generate -- Name` | Generate from entity changes, then register in `src/database/migrations/index.ts` |
| `npm run migration:run` / `migration:status` | Apply / check migrations |
| `npm run seed:baseline` | Production-safe: scoring policy v1 + first Super Admin only |
| `npm run db:reset` | Drop + recreate schema (refused in production) |

## Not in this build
Docker/Compose, reverse-proxy config, malware scanning of uploads, SSO/HRIS import, Bengali labels, automatic retention purge, load/security test evidence, NFR-14 role-based user guides.
