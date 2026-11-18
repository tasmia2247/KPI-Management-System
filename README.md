# KPI Management System — HR & ICT Pilot

Role-based KRA/KPI management built to *Enterprise SRS v1.1*:
HR controls KRA/KPI → Manager assigns tasks → Employee updates weekly progress →
Manager verifies → HR audits → System calculates KPI → Management reviews.

| Part | Stack | Port |
|------|-------|------|
| `backend/` | NestJS 12, TypeORM 0.3, PostgreSQL | 3006 |
| `frontend/` | Next.js 16 (App Router), React 19, Tailwind 4, TanStack Query | 3005 |

## Run locally

**Already set up on this machine?** Double-click `start-kpi.cmd` (or run `.\start-kpi.cmd` in a terminal).
It starts the development database, the API and the web app — skipping anything already running —
and opens http://localhost:3005. `stop-kpi.cmd` shuts all three down cleanly.

First-time setup:

Prerequisites: Node.js 22+, PostgreSQL 13+ (developed on 18).

> npm 10 can crash on install with `Cannot read properties of null (reading 'edgesOut')`.
> If it does, use `npx npm@11 install` instead of `npm install`.

```bash
# 1. API
cd backend
cp .env.example .env          # set DB_*, JWT_SECRET and the SEED_* values
npm install
npm run migration:run         # create the schema
npm run seed:demo             # demo organisation + first Super Admin (dev only)
npm run start:dev             # http://localhost:3006/api/v1  ·  docs at /api/docs

# 2. Web app (second terminal)
cd frontend
npm install
npm run dev                   # http://localhost:3005
```

`seed:demo` creates these accounts, all with the `SEED_DEMO_PASSWORD` from `backend/.env`
(the Super Admin uses `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`):

| Sign in as | Role | Use it to |
|------------|------|-----------|
| `superadmin@kpi.local` | Super Admin | accounts, settings, system health |
| `hr.admin@kpi.local` | HR Admin | library, cycles, policy, audit, finalise |
| `ict.manager@kpi.local`, `hr.manager@kpi.local` | Department Manager | assign tasks, verify progress |
| `director@kpi.local` | Manager (next level) | assigns/verifies the two managers' own tasks |
| `arif@`, `mitu@`, `sabbir@`, `lamia@`, `rafiq@`, `sadia@kpi.local` | Employee | weekly progress |
| `ceo@kpi.local` | Management | dashboards, results, decisions |

The demo data has one finalised cycle (Q3 2026, including the SRS 86.0 example for Arif)
and one open cycle (Q4 2026) with tasks, verified history and updates awaiting verification.

### Useful commands (in `backend/`)

| Command | What it does |
|---------|--------------|
| `npm test` | Calculation-engine unit tests (AC-1 = 86.0, rounding, cross-cycle) |
| `npm run test:acceptance` | 62 end-to-end checks of the SRS §10.2 acceptance criteria against a running, freshly seeded API (it changes data) |
| `npm run migration:generate -- Name` | Generate a migration from entity changes, then register it in `src/database/migrations/index.ts` |
| `npm run migration:run` / `migration:status` | Apply / check migrations |
| `npm run seed:baseline` | Production-safe: scoring policy v1 + first Super Admin only |
| `npm run db:reset` | Drop and recreate the schema (refused in production) |

## How it is built

**Web API.** Everything is under `/api/v1`. Success responses are `{ "data": ..., "meta"?: paging }`;
errors are `{ "error": { statusCode, code, message, details? }, "requestId" }`. Every response
carries `X-Request-Id`. OpenAPI docs are served at `/api/docs` (off in production unless `API_DOCS=true`).

**Security.** httpOnly cookie sessions (short-lived access token + revocable server-side session),
idle timeout, account lockout, bcrypt hashing, CSRF header check, rate limiting, Helmet.
Roles and department scope are enforced on the server for every route, report and export;
scope always comes from the user's employee record, never from ids in the request.

**Caching.** The API does not query PostgreSQL for data that has not changed:
the signed-in principal, system settings, scoring policies, the KRA/KPI library, master data,
cycles, dashboards and reports are served from an application cache (`common/cache.service.ts`)
and invalidated by the writes that affect them. The web app adds a client cache (TanStack Query),
so moving between screens reuses data already loaded. Cache hit rate is shown on
*System Health*. The cache is in-process — correct for one API instance; to run several
instances, re-implement `CacheService` over Redis (callers do not change).

**Data integrity.** Schema changes go through migrations only. The audit trail, verification
decisions, HR audit actions, cycle snapshots and version history are append-only at the database
level (triggers reject UPDATE/DELETE/TRUNCATE). Finalised evaluations are locked; reopening needs
a reason and produces a new calculation run while keeping the old one.

**Calculation.** `modules/calculation/engine.ts` — formula `WA-1.0`, decimal arithmetic:
task score = weightage × verified achievement ÷ 100; overall = sum, rounded half-up to 1 dp.
Carried-forward tasks score only progress beyond the baseline locked in the previous cycle.

**Background jobs** (`modules/jobs`) — weekly reminders, missed-week flags, overdue tasks,
deadline reminders, compliance refresh, housekeeping. Idempotent, advisory-locked (safe with
several instances), each run recorded and visible on *System Health*.

## SRS §11 decisions as implemented

All sixteen open decisions use the SRS recommended default. Those marked *policy* are editable by
HR under **Scoring Policy** (each change publishes a new version; cycles keep the version they
were opened with) — HR should confirm them before production scoring.

| | Decision | Implemented as |
|-|----------|----------------|
| OI-1 | Marks vs weightage | Marks are recorded/reported; weightage alone drives the score |
| OI-2 | Cycle achievement | Latest manager-verified cumulative % at the cycle end date |
| OI-3 | Department score | Simple average of finalised scores; not-scored excluded; disclosed on reports |
| OI-4 | Manager's own tasks | Line manager or HR-designated alternate reviewer; never self |
| OI-5 | Result visibility | HR always; Management/Managers after the cycle is finalised; employees after HR publishes (*policy*) |
| OI-6 | Transfers | Effective-dated placement history; tasks stay with their cycle and department at assignment |
| OI-7 | Bands/grades | None shown — score ranges only |
| OI-8 | Retention | Nothing is deleted; no automatic purge (retention rules to be defined) |
| OI-9 | Evidence | Per KPI/task "evidence required"; types and size set by Super Admin |
| OI-10 | Language/email | English; in-app notifications always, email when SMTP is configured |
| OI-12 | Cross-cycle tasks | Snapshot at cut-off; carry-forward with baseline; weightage rule is *policy* |
| OI-13 | Missing updates | Flagged as Missed; never zero unless HR applies the zero rule with a reason (*policy*) |
| OI-14 | KPI types | Only percentage higher-is-better is assignable; other types are stored but blocked |
| OI-15 | KPI change requests | Manager proposes, HR approves, published as a new version |
| OI-16 | Task changes after progress | Reason + effective date + versions; HR approval for weightage/KPI/outcome (*policy*) |

## Deploying

Docker packaging is deliberately not included yet. Without it:

1. **Database** — PostgreSQL 13+, a database and a user for the app. Back up the database and
   the evidence folder together (daily per NFR-7) and test a restore before go-live.
2. **API** — `npm ci && npm run build`, then `NODE_ENV=production node dist/main.js` under a process
   manager. Set the variables in `backend/.env.example`: a strong `JWT_SECRET`,
   `COOKIE_SECURE=true`, `TRUST_PROXY=true`, `APP_URL` = the public web URL, and `UPLOAD_DIR` on a
   persistent, non-public volume. Run `node dist/database/cli.js migration:run` on each release
   (or set `DB_MIGRATIONS_RUN=true`), then `seed:baseline` once.
3. **Web** — set `API_URL` to the API's internal address, `npm ci && npm run build`, then run the
   standalone server: `PORT=3005 node .next/standalone/server.js`, with `.next/static` and `public`
   copied into `.next/standalone/` first.
4. **Reverse proxy** — terminate HTTPS and route all traffic to the web app; it proxies `/api/*`
   to the API, so the API need not be exposed directly. Allow request bodies up to the evidence
   size limit. `GET /api/v1/health` is the health probe.

## Not in this build

Docker/Compose and reverse-proxy config, malware scanning of uploads, SSO/HRIS import, Bengali
labels, an automatic retention purge, load/security test evidence, and the role-based user
guides required by NFR-14.
