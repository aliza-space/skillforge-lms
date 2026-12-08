# Implementation Roadmap

This roadmap tracks completed foundation work (**Task 0** and **Step 1 Audit**) and the **remaining planned implementation steps** for the Online Learning & Course Recommendation Platform.

> **Progress Boundary:** **Task 0**, **Step 1 (Audit)**, **Step 2**, **Step 3**, **Step 4**, **Step 5**, **Step 6**, **Step 7**, and **Step 8 (NestJS Recommendation Gateway & Analytics APIs)** are **COMPLETED**. **Steps 9 and 10 are PLANNED and NOT YET STARTED.**

---

## Status Summary

| Phase | Title | Status |
| :--- | :--- | :--- |
| **Task 0** | Project Initialization & Architecture Documentation | **COMPLETED** |
| **Step 1 (Audit)** | Requirements, System Architecture & Technical Specification Audit | **COMPLETED** |
| **Step 2** | Infrastructure Bootstrapping & Prisma Database Schema | **COMPLETED** |
| **Step 3** | NestJS Core Foundation, Authentication, RBAC & BFF Session | **COMPLETED** |
| **Step 4** | Course Management, Instructor APIs, Catalog & Lesson CRUD | **COMPLETED** |
| **Step 5** | Enrollment, Progress, Ratings, Wishlist, Quiz, Certificate & Interaction APIs | **COMPLETED** |
| **Step 6** | Meilisearch Discovery & BullMQ/Redis Background Indexing | **COMPLETED** |
| **Step 7** | Python FastAPI Recommendation Microservice (`apps/reco`) | **COMPLETED** |
| **Step 8** | NestJS Recommendation Gateway, Caching & Analytics APIs | **COMPLETED** |
| **Step 9** | Next.js Frontend Application (`apps/web`) | **PLANNED / NOT STARTED** |
| **Step 10** | Full-Stack Dockerization, E2E Validation & Hardening | **PLANNED / NOT STARTED** |

---

## Completed Foundation Phases

### Task 0 — Project Initialization and Architecture Documentation (`COMPLETED`)
- **Objective:** Establish directory layout (`apps/web`, `apps/api`, `apps/reco`, `infra`, `docs`), Git hygiene, `.env.example`, base `docker-compose.yml`, root `README.md`, and initial architecture docs.
- **Deliverables:** Repository structure, `.gitignore`, `.env.example`, `docker-compose.yml`, `README.md`, `docs/*`.

### Step 1 (Audit) — Requirements, System Architecture & Technical Specification Audit (`COMPLETED`)
- **Objective:** Audit all functional requirements, database constraints, API endpoints, service communication flows, and resolve architectural ambiguities prior to scaffolding code.
- **Deliverables:** Updated `PROJECT_OVERVIEW.md`, `SYSTEM_ARCHITECTURE.md`, `DATABASE_DESIGN.md`, `API_SPECIFICATION.md`, `IMPLEMENTATION_ROADMAP.md`, `DEVELOPMENT_GUIDELINES.md`, `ENVIRONMENT_SETUP.md`, and `README.md`.

### Step 2 — Infrastructure Bootstrapping & Prisma Database Schema (`COMPLETED`)
- **Objective:** Initialize `apps/api` NestJS workspace, configure Prisma ORM, define all audited PostgreSQL models (`User`, `RefreshToken`, `Course`, `CourseModule`, `Lesson`, `Enrollment`, `Progress`, `Quiz`, `QuizAttempt`, `Certificate`, `Rating`, `Wishlist`, `Skill`, `CourseSkill`, `UserSkill`, `Interaction`), run initial migrations (including active-enrollment partial unique index), and create deterministic seed scripts.
- **Dependencies:** Step 1 Audit approval; running PostgreSQL, Redis, and Meilisearch via `docker-compose.yml`.
- **Deliverables Implemented:** `infra/` configs, `docker-compose.yml` healthchecked services, `apps/api` NestJS bootstrap with Helmet/CORS/ValidationPipe/`/api/v1/health`, `prisma/schema.prisma`, `20261206195056_init` migration, `prisma/seed.ts`, and `docs/ARCHITECTURE_DECISIONS.md`.

### Step 3 — NestJS Core Foundation, Authentication, RBAC & BFF Session (`COMPLETED`)
- **Objective:** Implement global standard error envelope, JWT access + rotated/hashed DB refresh tokens with reuse detection, brute-force protection, RBAC (`STUDENT`, `INSTRUCTOR`, `ADMIN`), and Next.js BFF `HttpOnly` cookie auth routes.
- **Dependencies:** Step 2.
- **Deliverables Implemented:** `GlobalHttpExceptionFilter`, `ThrottlerGuard` + login lockout, `AuthModule` (`/auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/me`), `JwtAuthGuard`, `RolesGuard`, `@Roles()`, `@CurrentUser()`, `@Public()`, minimal Next.js BFF foundation (`apps/web/src/app/api/auth/*`), Jest unit + Supertest PostgreSQL integration tests, and Vitest BFF tests.

### Step 4 — Course Management, Instructor APIs, Catalog & Lesson CRUD (`COMPLETED`)
- **Objective:** Implement course creation/editing/publishing/archiving, catalog discovery (PostgreSQL keyword search, filters, sorting, pagination), instructor ownership & admin management, video/text lesson CRUD & reordering, and Next.js BFF course/lesson routes.
- **Dependencies:** Step 3.
- **Deliverables Implemented:** `@OptionalAuth()`, `PaginationQueryDto`, `CoursesModule`, `LessonsModule`, Next.js BFF `/api/courses/*` and `/api/lessons/*` route handlers, Jest integration suite (`courses-lessons.e2e.spec.ts`), and Vitest BFF suite (`courses-bff.spec.ts`).

### Step 5 — Enrollment, Progress, Ratings, Wishlist, Quiz, Certificate & Interaction APIs (`COMPLETED`)
- **Objective:** Implement course enrollment (preventing duplicate active enrollments), lesson progress tracking (`Progress`), ratings & wishlists (unique per user-course), quiz creation/submission/scoring with pass thresholds (`Quiz`, `QuizAttempt`), completion certificates (`Certificate`), and interaction telemetry (`Interaction`).
- **Dependencies:** Step 4.
- **Deliverables Implemented:** `EnrollmentsModule` (`EnrollmentsService`, `CompletionService`), `ProgressModule`, `RatingsWishlistService` on `CoursesModule`, `QuizzesModule`, `InteractionsModule`, Next.js BFF `/api/enrollments/*`, `/api/progress/*`, `/api/courses/[id]/{ratings,wishlist}`, `/api/courses/wishlist/me`, `/api/quizzes/*`, `/api/interactions/*` routes, unit tests (`completion-quiz.spec.ts`), PostgreSQL E2E tests (`learning-workflows.e2e.spec.ts`), and Vitest BFF tests (`step5-bff.spec.ts`).

### Step 6 — Meilisearch Discovery & BullMQ/Redis Background Indexing (`COMPLETED`)
- **Objective:** Configure `@nestjs/bullmq` queues (`search-index`, `reco-refresh`, `analytics-events`) and Meilisearch `courses` index synchronization on course publish/update/archive/rating/lesson/enrollment changes.
- **Dependencies:** Step 4, Step 5, Redis & Meilisearch containers.
- **Deliverables Implemented:** `SearchOutboxEvent` migration (`20261206203614_add_search_outbox`), `QueueModule` (`search-index`, `reco-refresh`, `analytics-events`, `RedisHealthService`), `SearchModule` (`SearchService`, `SearchIndexProcessor`, `SearchController`), transactional outbox sync across Courses/Lessons/Ratings/Enrollments, Meilisearch-backed `/courses` catalog discovery, `/search/{courses,reindex,recover,outbox/stats}`, Next.js BFF `/api/search/*` routes, expanded `/api/v1/health` probes, unit/E2E/BFF tests, and outage-recovery verification.

### Step 7 — Python FastAPI Recommendation Microservice (`apps/reco`) (`COMPLETED`)
- **Objective:** Build the Python/FastAPI recommender using Pandas, NumPy, and Scikit-learn with `X-Internal-API-Key` security. Implement deterministic hybrid personalized recommendations, TF-IDF cosine similarity for similar courses, trending fallback, skill-gap analyzer, and cold-start fallbacks.
- **Dependencies:** Step 2, Step 5, least-privilege `reco_readonly` DB role (ADR-001 update), and containerized Python `3.12` runtime (`python:3.12-slim-bookworm`).
- **Deliverables Implemented:** `infra/postgres/{02-reco-readonly.sh,grant-reco-readonly.sql}`, `apps/reco` FastAPI application factory (`GET /health`, `GET /ready`, `/recommend/{user,similar,trending,skillgap,refresh}` + `/internal/v1/*` aliases), Redis cache-aside with circuit-breaker fallback, `docker-compose.yml` internal `reco` container (no published host ports), `ruff`, `mypy`, and `pytest` unit + integration + live DB/Redis suites.

### Step 8 — NestJS Recommendation Gateway, Caching & Analytics APIs (`COMPLETED`)
- **Objective:** Connect NestJS to internal FastAPI (`X-Internal-API-Key`), wire BullMQ `reco-refresh` cache invalidation across course/enrollment/rating/wishlist/completion mutations, harden interaction telemetry, and implement learner, instructor, and admin analytics endpoints plus Next.js BFF proxy routes.
- **Dependencies:** Step 5, Step 6, Step 7.
- **Deliverables Implemented:** `RecommendationsModule` (`RecoClientService`, `RecommendationsService`, `RecommendationsController`, `RecoRefreshProcessor`), `@Global() RecoRefreshService` (`keepLastIfActive` BullMQ deduplication), `InteractionsService` privilege & duplicate telemetry guards, `AnalyticsModule` (`/analytics/learner/me`, `/analytics/courses/:id`, `/analytics/overview` with PostgreSQL aggregations + auth-scoped Redis cache), Next.js BFF `/api/recommend/*` & `/api/analytics/*` routes, unit/E2E/Vitest suites, and live outage recovery verification.

### Step 9 — Next.js Frontend Application (`apps/web`) (`COMPLETED`)
- **Objective:** Build the Next.js + React + TypeScript + Tailwind CSS frontend consuming NestJS `/api/v1/*` exclusively, with HttpOnly cookie / BFF auth handling, search/filters, wishlist, course player, quiz runner, certificates, recommendations, skill-gap tool, and analytics dashboards.
- **Dependencies:** Steps 3–8.
- **Deliverables Implemented:** Responsive `apps/web` App Router application (`/`, `/login`, `/register`, `/courses`, `/courses/[id]`, `/learn/[courseId]`, `/skill-gap`, `/dashboard`, `/instructor`, `/instructor/courses/[id]/analytics`, `/admin`), typed same-origin `/api/*` BFF client (`src/lib/api-client.ts`) & `AuthProvider` (`HttpOnly` cookie session state isolation), reusable accessible UI (`Navbar`, `CourseCard`, `RecommendationSection`, `AccessibleBarChart`, `StatusAlert`), Vitest UI, API client & page-level test suites (`step9-api-client.spec.ts`, `step9-ui-components.spec.ts`, `step9-pages.spec.ts`), plus `tsc --noEmit`, ESLint, and production `next build` verification.

### Step 10 — Full-Stack Dockerization, E2E Validation & Hardening (`COMPLETED`)
- **Objective:** Add Dockerfiles for `apps/web`, `apps/api`, and `apps/reco` into `docker-compose.yml`, run full end-to-end tests across all containers, verify healthchecks and security rules, and finalize documentation.
- **Dependencies:** Steps 2–9.
- **Deliverables Implemented:** Multi-stage non-root runtime Dockerfiles (`apps/api/Dockerfile` with `migrator` & `runtime` targets + `.dockerignore`, `apps/web/Dockerfile` standalone runtime + `.dockerignore`, `apps/reco/Dockerfile`), network-segmented `docker-compose.yml` (`app_network` for `web` <-> `api`; `backend_network` for `postgres`, `redis`, `meilisearch`, `migrate`, `reco`, `api`, with `seed` compose profile), idempotent post-migration `reco_readonly` grants (`apply-reco-grants.js`), strict production `validateEnv` placeholder/distinct-secret guards, readiness & liveness probes (`/api/v1/health/{live,ready}`, `/api/health`), full-stack integration + outage-recovery verification, Playwright Chrome E2E suite (`apps/web/e2e/full-stack.e2e.spec.ts`), and updated operational documentation.
