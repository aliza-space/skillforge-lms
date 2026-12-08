# System Architecture

> **Document Status:** Step 10 Complete Architecture — All application and infrastructure services (`web`, `api`, `migrate`, `reco`, `postgres`, `redis`, `meilisearch`) are containerized with multi-stage non-root builds and segmented Docker networks (`app_network` and `backend_network`).

## 1. High-Level Architecture

The platform uses a **service-oriented modular architecture** orchestrated with Docker Compose. PostgreSQL is the single source of truth, NestJS (`apps/api`) serves as both the core LMS backend and authenticated API gateway, and FastAPI (`apps/reco`) runs isolated internal recommendation computation.

```mermaid
flowchart LR
    Browser["User Browser"] -->|"HTTP/HTTPS"| Web["Next.js Frontend (apps/web)"]
    Web -->|"REST JSON + JWT / HttpOnly Cookies"| Api["NestJS Core API & Gateway (apps/api)"]
    Api -->|"Prisma ORM (TCP)"| Pg[("PostgreSQL (Source of Truth)")]
    Api -->|"Cache & BullMQ Queues (TCP)"| Redis[("Redis")]
    Api -->|"Index & Search (HTTP REST)"| Meili[("Meilisearch")]
    Api -->|"Internal REST + X-Internal-API-Key"| Reco["FastAPI Recommender (apps/reco)"]
    Reco -->|"Optional Response Cache (reco:v1:*)"| Redis
    Reco -->|"Least-Privilege Read-Only SELECT (reco_readonly)"| Pg
```

---

## 2. End-to-End Request Flow

All client interactions follow this canonical execution path:

1. **Browser -> Next.js:** The user's browser sends page and UI action requests to the Next.js (`apps/web`) application.
2. **Next.js -> NestJS:** Next.js communicates exclusively with the NestJS (`apps/api`) backend over `/api/v1/*` REST endpoints (via server-side fetches or authenticated browser requests). Next.js never connects directly to PostgreSQL, Redis, Meilisearch, or FastAPI.
3. **NestJS Auth & Authz:** NestJS validates the caller's JWT access token, resolves user identity, and enforces role-based (`STUDENT`, `INSTRUCTOR`, `ADMIN`) and resource-ownership guards.
4. **NestJS -> PostgreSQL (via Prisma):** For transactional LMS operations (auth, courses, enrollments, lessons, progress, quizzes, certificates, ratings, wishlists, interactions), NestJS reads and writes to PostgreSQL using Prisma ORM.
5. **NestJS -> FastAPI (Recommendations, Step 8):** For recommendation requests (`GET /api/v1/recommend/user`, `GET /api/v1/recommend/similar`, `GET /api/v1/recommend/trending`, `POST /api/v1/recommend/skillgap`), NestJS enforces JWT auth/course visibility, attaches `X-Internal-API-Key` server-to-server via `RecoClientService` (`RECO_TIMEOUT_MS`), validates FastAPI's JSON payload, and maps outages cleanly to `503 RECO_SERVICE_UNAVAILABLE`. FastAPI checks its Redis response cache (`reco:v1:*`) before computing on PostgreSQL read-only snapshots.
6. **Redis (Caching & Background Jobs):** Redis backs BullMQ queues (`search-index`, `reco-refresh`, `analytics-events`) and short-lived caches (`reco:v1:*` invalidated by `RecoRefreshProcessor` on catalog/user mutations, plus auth-scoped `analytics:v1:*` caches in `AnalyticsService` with `ANALYTICS_CACHE_TTL_SECONDS`).
7. **Meilisearch (Course Discovery):** NestJS routes `/api/v1/search/courses` queries to Meilisearch for typo-tolerant full-text search, faceted filtering, and sorting.
8. **PostgreSQL Source of Truth:** All derived stores (Meilisearch index, Redis caches, FastAPI ML feature matrices) can be rebuilt from PostgreSQL at any time.

---

## 3. Service Breakdown

### 3.1 Frontend (`apps/web`)
- **Stack:** Next.js, React, TypeScript, Tailwind CSS.
- **Responsibilities:** Server/client rendering for course discovery, wishlist, course player (video & text lessons), quiz runner, certificate view, recommendation widgets, skill-gap analyzer, and instructor/admin dashboards.

### 3.2 Backend API & Gateway (`apps/api`)
- **Stack:** NestJS, TypeScript, Prisma ORM.
- **Responsibilities:**
  - Modular domain architecture: `Auth`, `Users`, `Courses`, `Lessons`, `Enrollments`, `Progress`, `Quizzes`, `Wishlist`, `Ratings`, `Certificates`, `Interactions`, `Search`, `Recommendations` (gateway), and `Analytics`.
  - Input validation (`class-validator`), uniform error handling, JWT/RBAC enforcement, and BullMQ job producers/workers.

### 3.3 Recommendation Microservice (`apps/reco`)
- **Stack:** Python 3.12 (`python:3.12-slim-bookworm`), FastAPI `0.115.6`, Pandas `2.2.3`, NumPy `2.1.3`, Scikit-learn `1.5.2`, Pydantic v2, `psycopg` 3 (read-only pool), `redis` 5.
- **Responsibilities & Boundaries:**
  - **Internal-only service** on `backend_network` (`fsd2-reco:8000`) with zero published host ports, restrictive empty-by-default CORS, non-root `appuser` container runtime, and constant-time `X-Internal-API-Key` validation.
  - Unreachable from both browsers and `apps/web` (`web` is isolated on `app_network`).
  - Queries PostgreSQL strictly via `reco_readonly` (`default_transaction_read_only = on`, column-scoped `User(id, name, role, isActive)` + non-PII catalog/signal tables). Never exposes emails, hashes, or unpublished (`DRAFT`/`ARCHIVED`) courses.
  - **Deterministic Algorithms (not offline trained neural/SGD ML models):**
    - *Personalized Hybrid (`GET /recommend/user`):* Configurable weights (`0.45` content + `0.35` item-item CF + `0.20` Bayesian popularity) dynamically normalized when collaborative overlap is absent; excludes `COMPLETED`, `DROPPED`, and `ACTIVE` (when `exclude_enrolled=true`) courses while preserving viewed/wishlisted/rated candidates.
    - *Similar Courses (`GET /recommend/similar`):* Weighted `0.65` TF-IDF bigram cosine similarity + `0.30` structured `CourseSkill` cosine overlap + `0.05` level/rating tie-break.
    - *Trending & Cold-Start (`GET /recommend/trending`, zero-history `/recommend/user`):* Bayesian rating (`m=3`) + `log1p(enrollments)` + 30-day interaction velocity + freshness decay normalized to `[0, 1]`.
    - *Skill-Gap (`POST /recommend/skillgap`):* Set difference against explicit + DB `UserSkill` + completed-course skills ranked by missing-skill coverage (`0.65`), weight focus (`0.20`), and popularity prior (`0.15`).
  - Uses Redis (`reco:v1:<namespace>:<hash>`, TTL `RECO_CACHE_TTL_SECONDS`) optionally with a 5-second failure cooldown circuit-breaker and validates cached IDs against current `PUBLISHED` course IDs.

### 3.4 Backing Infrastructure
- **PostgreSQL 16:** Primary relational store managed via Prisma migrations.
- **Redis 7:** Key-value cache (`RECO_CACHE_TTL_SECONDS`) and BullMQ message broker.
- **Meilisearch v1.11:** Course search index synchronized asynchronously from PostgreSQL.
- **Docker & Docker Compose:** Local and deployment container orchestration.

---

## 4. Inter-Service Communication Matrix

| Caller | Callee | Protocol | Purpose | Authentication / Security |
| :--- | :--- | :--- | :--- | :--- |
| Browser | `apps/web` | HTTPS / HTTP | UI rendering & interactions | Session cookies |
| `apps/web` | `apps/api` | REST JSON (`/api/v1/*`) | Core LMS, search, analytics, recommendations | JWT Access Token (`Bearer` or HttpOnly cookie) + CORS |
| `apps/api` | `PostgreSQL` | TCP (Prisma Client) | Source-of-truth CRUD & analytics queries | `DATABASE_URL` inside private network |
| `apps/api` | `Redis` | TCP (`REDIS_URL`) | Caching & BullMQ job queues | Private Docker network |
| `apps/api` | `Meilisearch` | HTTP REST (`MEILI_HOST`) | Course indexing & search | `MEILI_MASTER_KEY` / scoped API key |
| `apps/api` | `apps/reco` | Internal HTTP REST (`RECO_SERVICE_URL`) | Recommendation & skill-gap computation | `X-Internal-API-Key` (`RECO_INTERNAL_API_KEY`) |

---

## 5. Finalized Architectural Decisions & Open Questions

### Finalized Decisions (Step 1 Audit)
1. **JWT Access & Refresh Token Strategy:**
   - Access tokens are short-lived signed JWTs (`15m`, `JWT_ACCESS_SECRET`) carrying `sub` (userId) and `role`.
   - Refresh tokens are long-lived (`7d`, `JWT_REFRESH_SECRET`), persisted as cryptographic hashes in the PostgreSQL `RefreshToken` table, rotated on every `/auth/refresh` call, and explicitly revoked on `/auth/logout` or reuse detection.
2. **Token Storage Strategy in Next.js:**
   - Tokens are **never stored in `localStorage` or `sessionStorage`** to prevent XSS exfiltration.
   - Refresh tokens are stored in `HttpOnly`, `SameSite=Lax` (`Secure` in production) cookies; access tokens are either stored in a short-lived `HttpOnly` cookie or held strictly in server/memory session via Next.js BFF route handlers.
3. **Redis / BullMQ Background Job Architecture:**
   - Standardize on **`@nestjs/bullmq`** backed by Redis (`REDIS_URL`).
   - Planned queues:
     - `search-index`: Upserts/deletes course documents in Meilisearch on publish, update, rating update, or archive.
     - `reco-refresh`: Invalidates recommendation caches or triggers feature matrix refresh after major catalog/interaction changes.
     - `analytics-events`: Optional async batching/aggregation for high-volume telemetry (`Interaction`) writes.
4. **Course Search Indexing & Synchronization (Transactional Outbox + BullMQ):**
   - Only `PUBLISHED` courses are indexed in Meilisearch (`courses` index).
   - Every course/lesson/rating/enrollment mutation affecting search persists a `SearchOutboxEvent` inside the same PostgreSQL transaction (`PENDING`), then enqueues a deduplicated BullMQ job (`outbox-${id}`) on `search-index` with exponential backoff retries (`attempts: 5`, `delay: 1000ms`).
   - Workers read authoritative PostgreSQL state before writing to Meilisearch and mark `PROCESSED` only after Meilisearch confirms task success. Full backfill runs via `POST /api/v1/search/reindex`, and pending/failed event recovery runs via `POST /api/v1/search/recover` (`ADMIN`).
5. **Adopted Decisions (Step 2 ADRs & Step 7 Update):** See [ARCHITECTURE_DECISIONS.md](./ARCHITECTURE_DECISIONS.md) for ADRs (updated ADR-001 least-privilege `reco_readonly` PostgreSQL access + optional Redis cache/invalidation hook; Next.js BFF + HttpOnly cookies; restrictive course deletion; nullable `Interaction.userId`).
