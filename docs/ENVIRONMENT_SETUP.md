# Environment Setup

> **Document Status:** Step 10 Complete Setup & Operations Guide — Full-stack Docker Compose (`postgres`, `redis`, `meilisearch`, `migrate`, `reco`, `api`, `web`), host-dev workflow, migrations, seeding, QA/Playwright suites, health checks, and volume backup/restore procedures.

## 1. Required Runtimes & Prerequisites

| Tool | Minimum Version | Purpose | Workspace Check (2026-12-07) |
| :--- | :--- | :--- | :--- |
| **Node.js** | `v20.x` / `v22.x` LTS | Runs `apps/web` (Next.js) and `apps/api` (NestJS) | **Installed:** `v22.23.5` |
| **npm** | `v10.x` | JavaScript/TypeScript package management | **Installed:** `10.9.9` |
| **Python** | `3.11+` | Runs `apps/reco` (FastAPI + Scikit-learn) | **Containerized (`python:3.12-slim-bookworm`)** in `apps/reco/Dockerfile` (missing locally on host) |
| **pip** | `23+` | Installs pinned `apps/reco` dependencies | **Containerized (`pip 24.3.1`)** |
| **Docker** | `24+` | Containerizes services and backing stores | **Installed:** `29.10.1` (daemon active) |
| **Docker Compose** | `v2+` | Multi-container orchestration | **Installed:** `v5.8.1` |
| **Git** | `2.40+` | Version control | **Installed:** `2.56.1.windows.2` |

> **Containerized Python Note:** `apps/reco` builds and runs cleanly via `docker compose up -d --build --wait` using `python:3.12-slim-bookworm` without requiring a host Python installation.

---

## 2. Environment Variables (`.env.example`)

All environment variables follow `UPPER_SNAKE_CASE` grouped by service prefix. Copy `.env.example` to `.env` in the repository root and replace placeholder values before running services:

```powershell
Copy-Item .env.example .env
```

| Variable | Description | Example / Placeholder |
| :--- | :--- | :--- |
| `NODE_ENV` | Node runtime environment | `development` |
| `APP_ENV` | Global application environment flag | `development` |
| `POSTGRES_HOST` | PostgreSQL hostname | `localhost` (or `postgres` in Docker) |
| `POSTGRES_PORT` | PostgreSQL port | `5432` |
| `POSTGRES_DB` | Database name | `lms_platform` |
| `POSTGRES_USER` | Database username | `lms_user` |
| `POSTGRES_PASSWORD` | Database password (local/dev placeholder) | `replace_with_local_postgres_password` |
| `DATABASE_URL` | Full Prisma PostgreSQL connection URI | `postgresql://lms_user:...@localhost:5432/lms_platform?schema=public` |
| `REDIS_HOST` | Redis hostname | `localhost` (or `redis` in Docker) |
| `REDIS_PORT` | Redis port | `6379` |
| `REDIS_URL` | Full Redis connection URI (cache + BullMQ) | `redis://localhost:6379` |
| `MEILI_HOST` | Meilisearch HTTP endpoint | `http://localhost:7700` |
| `MEILI_PORT` | Meilisearch port | `7700` |
| `MEILI_ENV` | Meilisearch mode (`development` / `production`) | `development` |
| `MEILI_MASTER_KEY` | Meilisearch master API key (required by `apps/api`) | `replace_with_local_meili_master_key` |
| `MEILI_INDEX_COURSES` | Meilisearch course index UID | `courses` |
| `BULLMQ_SEARCH_CONCURRENCY` | Worker concurrency for `search-index` queue | `5` |
| `API_PORT` | NestJS backend port | `3001` |
| `API_PREFIX` | Global NestJS route prefix | `api/v1` |
| `CORS_ORIGIN` | Allowed frontend origin | `http://localhost:3000` |
| `JWT_ACCESS_SECRET` | Signing secret for JWT access tokens | `replace_with_jwt_access_secret` |
| `JWT_ACCESS_EXPIRES_IN` | Access token TTL | `15m` |
| `JWT_REFRESH_SECRET` | Signing secret for JWT refresh tokens (min 16 chars) | `replace_with_jwt_refresh_secret_min_16_chars` |
| `JWT_REFRESH_EXPIRES_IN` | Refresh token TTL | `7d` |
| `INSTRUCTOR_INVITE_CODE` | Required approval code for `INSTRUCTOR` self-registration | `replace_with_instructor_invite_code` |
| `RECO_PORT` | FastAPI internal container port | `8000` |
| `RECO_SERVICE_URL` | Base URL for `apps/reco` reachable internally | `http://reco:8000` |
| `RECO_INTERNAL_API_KEY` | Shared internal key between `apps/api` and `apps/reco` | `replace_with_internal_service_key` |
| `RECO_TIMEOUT_MS` | Server-to-server HTTP timeout for `apps/api` -> `apps/reco` | `5000` |
| `RECO_DB_USER` | Read-only PostgreSQL role for `apps/reco` | `reco_readonly` |
| `RECO_DB_PASSWORD` | Password for `reco_readonly` role | `replace_with_reco_readonly_password` |
| `RECO_READONLY_DATABASE_URL` | Least-privilege read-only DB connection URI for `apps/reco` | `postgresql://reco_readonly:...@localhost:5432/lms_platform` |
| `RECO_CACHE_TTL_SECONDS` | Redis TTL for cached recommendations (`reco:v1:*`) | `300` |
| `ANALYTICS_CACHE_TTL_SECONDS` | Redis TTL for NestJS analytics caches (`analytics:v1:*`) | `60` |
| `RECO_LOG_LEVEL` | Structured log verbosity (`DEBUG`/`INFO`/`WARNING`/`ERROR`) | `INFO` |
| `RECO_HYBRID_CONTENT_WEIGHT` | Content weight in hybrid ranking | `0.45` |
| `RECO_HYBRID_COLLAB_WEIGHT` | Collaborative weight in hybrid ranking | `0.35` |
| `RECO_HYBRID_POPULARITY_WEIGHT` | Popularity prior weight in hybrid ranking | `0.20` |
| `WEB_PORT` | Next.js frontend port | `3000` |
| `API_INTERNAL_URL` | Server-only NestJS API URL used by Next.js BFF | `http://localhost:3001/api/v1` |
| `COOKIE_SECURE` | Optional override (`true`/`false`) for BFF `Secure` cookie flag (default `false` in `.env.example` for `http://localhost:3000`; automatic `true` when `APP_ENV=production`) | `false` |
| `NEXT_PUBLIC_APP_NAME` | Public display name baked into Next.js bundle | `SkillForge LMS` |

*(Note: Per updated ADR-001 in [ARCHITECTURE_DECISIONS.md](./ARCHITECTURE_DECISIONS.md), `apps/reco` connects strictly via the least-privilege `reco_readonly` PostgreSQL role configured with `default_transaction_read_only = on` and column-scoped `SELECT` privileges excluding `User.email` and `User.passwordHash`.)*

---

## 3. Docker Compose Full-Stack Orchestration (Step 10)

The root `docker-compose.yml` orchestrates all infrastructure and application services across two isolated bridge networks:
- **`app_network`:** Connects `web` (`3000`) <-> `api` (`3001`) only. `web` cannot reach `postgres`, `redis`, `meilisearch`, or `reco`.
- **`backend_network`:** Connects `postgres`, `redis`, `meilisearch`, `migrate`, `reco` (internal `8000` only, **never published to host**), and `api`.

### Secret Generation (Required for Production `APP_ENV=production`)
When `NODE_ENV=production` and `APP_ENV=production`, `apps/api` rejects `.env.example` placeholder strings (`replace_with_*`) and duplicate `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` values, and requires `RECO_INTERNAL_API_KEY` (`>= 16` chars). Generate fresh cryptographically random secrets:
```powershell
# PowerShell (repeat for each distinct secret)
-join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })
```
```bash
# POSIX / OpenSSL
openssl rand -hex 32
```

### Startup & Shutdown Commands
1. Validate Compose configuration:
   ```powershell
   docker compose config -q
   ```
2. **Development / Local Stack Startup** (`APP_ENV=development`, `COOKIE_SECURE=false` for `http://localhost:3000`):
   ```powershell
   docker compose up -d --build --wait
   ```
3. **Production-Oriented Startup** (`APP_ENV=production`, `COOKIE_SECURE=true`, freshly generated secrets behind HTTPS termination):
   ```powershell
   docker compose up -d --build --wait
   ```
   *(Never rely on host dev ports for PostgreSQL/Redis in internet-facing deployments; restrict firewall rules or remove dev port bindings via a Compose override.)*
4. **Deliberate Development Seeding** (never runs automatically in production):
   ```powershell
   docker compose --profile seed run --rm seed
   ```
   Then trigger full Meilisearch indexing (`POST /api/search/reindex` as seeded admin) or run admin search reindex from `/admin`.
5. Check container health (`postgres`, `redis`, `meilisearch`, `migrate` Exited 0, `reco`, `api`, `web`):
   ```powershell
   docker compose ps -a
   ```
6. Graceful shutdown:
   ```powershell
   docker compose down
   ```

> **Host Port Conflict Note:** On hosts where `5432` or `6379` are already bound, set `POSTGRES_PORT=5433` and `REDIS_PORT=6380` in `.env`. Compose internal service URLs (`postgres:5432`, `redis:6379`, `http://meilisearch:7700`, `http://reco:8000`, `http://api:3001/api/v1`) are isolated from host port overrides automatically.

---

## 4. NestJS Backend, Migrations, Seeding & Health Check (`apps/api`)

Run from `d:\IIP\FSD 2\apps\api` (host scripts load root `.env` automatically via `dotenv-cli`):

### Database Migrations & Reset
- Production/Container startup: `fsd2-migrate` runs `npx prisma migrate deploy && node prisma/apply-reco-grants.js` cleanly once before `api` and `reco` start. Never use `prisma db push` in production.
- Host validation & generation: `npm run prisma:validate` and `npm run prisma:generate`
- Create & apply dev migration: `npm run prisma:migrate:dev`
- Apply existing migrations: `npm run prisma:migrate:deploy`
- Reset local development database (destructive; re-applies migrations + seed): `npm run prisma:reset`

### Seeding & Local Development Credentials
- Seed idempotently inside Compose: `docker compose --profile seed run --rm seed` (or host: `npm run prisma:seed`)
- Seeded local-only accounts (password for all seeded dev accounts: `DevPassword123!`):
  - Admin: `admin@fsd2.local`
  - Instructors: `instructor1@fsd2.local`, `instructor2@fsd2.local`
  - Students: `student1@fsd2.local` through `student5@fsd2.local`

### Running & Verification (`apps/api`)
- Build: `npm run build`
- Lint & Typecheck: `npm run lint` and `npm run typecheck`
- Unit & Postgres Integration Tests: `npm test` (runs Jest unit + Supertest E2E suite against PostgreSQL)
- Health & Readiness endpoints:
  - `GET http://localhost:3001/api/v1/health/live` (process liveness)
  - `GET http://localhost:3001/api/v1/health/ready` (requires PostgreSQL, Redis, and Meilisearch all `up`; returns `503` otherwise)
  - `GET http://localhost:3001/api/v1/health` (full status; `200 degraded` if Redis/Meili down, `503` if PostgreSQL down)

### BullMQ Workers, Search Backfill & Outbox Recovery (`apps/api`)
- **Running Workers:** BullMQ `WorkerHost` processors (`search-index`, `reco-refresh`, `analytics-events`) run inside `apps/api` and shut down gracefully on `SIGTERM`.
- **Full Search-Index Backfill (`ADMIN`):** `POST /api/search/reindex` (or UI `/admin`)
- **Inspect Outbox & Failed BullMQ Jobs (`ADMIN`):** `GET /api/search/outbox/stats`
- **Recover Pending/Failed Outbox Events (`ADMIN`):** `POST /api/search/recover`

---

## 5. Next.js Frontend, BFF & Playwright E2E (`apps/web`)

Run from `d:\IIP\FSD 2\apps\web`:
- Start dev server: `npm run dev` (listens on `http://localhost:3000`)
- Standalone production build: `npm run build`
- Lint & Typecheck: `npm run lint` and `npm run typecheck`
- Vitest Unit & Page Suite: `npm test`
- Health & Readiness endpoints: `GET http://localhost:3000/api/health` (checks Next.js + upstream `api/v1/health/ready`) and `GET http://localhost:3000/api/health?probe=live`

### Playwright Browser E2E Suite
Playwright (`@playwright/test@1.51.1`) verifies full browser flows against the live Compose stack (`http://127.0.0.1:3000`):
```powershell
# Optional if bundled Chromium is used instead of installed system Chrome:
npx --prefix apps/web playwright install chromium

# Execute E2E tests against running Docker Compose stack:
npm --prefix apps/web run test:e2e
```
*(Set `PW_USE_BUNDLED=true` to use Playwright's downloaded Chromium instead of system Google Chrome.)*

### Cookie & Authentication Behavior
- Browser requests hit Next.js `/api/auth/{register,login,refresh,logout,me}`.
- Next.js BFF forwards to NestJS `/api/v1/auth/*` and stores tokens exclusively in `HttpOnly`, `SameSite=Lax` cookies (`fsd2_access_token` path `/`, `fsd2_refresh_token` path `/api/auth`).
- `Secure` flag is enabled automatically when `NODE_ENV=production` and `APP_ENV !== 'development'` (or explicitly via `COOKIE_SECURE=true`).

---

## 6. Internal FastAPI Recommendation Service (`apps/reco`)

Run QA and tests inside the containerized Python `3.12` dev image (`apps/reco`):
```powershell
docker build --target dev -t fsd2-reco:dev ./apps/reco
docker run --rm fsd2-reco:dev sh -c "ruff format --check app tests && ruff check app tests && mypy app tests && pytest -v tests/test_engine_unit.py tests/test_api_integration.py"
```
Health & readiness inside `backend_network`: `GET http://reco:8000/health` (liveness) and `GET http://reco:8000/ready` (PostgreSQL + Redis check).

---

## 7. Volume Backup, Restore & Troubleshooting

### Persistent Volume Backup & Restore
```powershell
# Backup PostgreSQL SQL dump
docker compose exec -T postgres pg_dump -U lms_user -d lms_platform > backup_$(Get-Date -Format yyyyMMdd_HHmmss).sql

# Restore PostgreSQL SQL dump into running postgres
Get-Content backup_file.sql | docker compose exec -T postgres psql -U lms_user -d lms_platform
```

### Troubleshooting & Limitations
- **`COOKIE_SECURE` on local HTTP:** Keep `APP_ENV=development` and `COOKIE_SECURE=false` for local `http://localhost:3000`; set `APP_ENV=production` and `COOKIE_SECURE=true` only behind HTTPS.
- **`fsd2-reco` / `postgres` unreachable from `web`:** Expected by design (`web` sits on `app_network`; browser traffic proxies exclusively via Next.js `/api/*` -> `api` -> `backend_network`).
- **Scope Limitations:** Course module management (`POST /courses/:id/modules`) remains deferred; recommendation algorithms use deterministic hybrid/TF-IDF/popularity heuristics rather than trained neural/SVD checkpoints; TLS/HTTPS reverse-proxy termination is delegated to external ingress/load-balancer infrastructure in production.
