# Architecture Decision Records (ADRs)

> **Document Status:** Adopted Baseline Defaults (Step 2) — Resolves the open design questions carried forward from the Step 1 Audit without modifying approved Step 1 constraints.

---

## ADR-001: PostgreSQL–FastAPI Data Synchronization (`Updated in Step 7: Least-Privilege Read-Only PostgreSQL + Optional Redis Cache`)
- **Decision:** FastAPI (`apps/reco`) reads authoritative published course, skill, enrollment, rating, wishlist, and interaction data directly via a dedicated **least-privilege read-only PostgreSQL role** (`reco_readonly`, configured with `default_transaction_read_only = on` and `SELECT`-only privileges excluding `RefreshToken`, `SearchOutboxEvent`, `User.email`, `User.passwordHash`, and `QuizAttempt.answers`) over `RECO_READONLY_DATABASE_URL`. Redis (`RECO_CACHE_TTL_SECONDS`, namespace `reco:v1:*`) acts strictly as an optional response cache with a 5-second failure cooldown circuit-breaker and `/internal/v1/cache/refresh` invalidation hook for BullMQ `reco-refresh`.
- **Rationale:** Enables independent internal microservice deployment and live eligibility checks against PostgreSQL before Step 8's NestJS gateway is built, prevents stale unpublished courses from being served out of Redis cache during TTL windows, and keeps writable credentials (`lms_user`) and PII encapsulated in `apps/api`.
- **Consequences:** Provisioning requires running `infra/postgres/02-reco-readonly.sh` / `infra/postgres/grant-reco-readonly.sql` cleanly once after Prisma migrations; `apps/reco` never opens write transactions or replaces PostgreSQL as the source of truth.

## ADR-002: Next.js Authentication Cookie Transport (`Next.js BFF + HttpOnly Cookies`)
- **Decision:** Use Next.js as a Backend-for-Frontend (BFF) layer storing session tokens in `HttpOnly`, `SameSite=Lax` (`Secure` in production) cookies rather than exposing raw tokens to browser JavaScript (`localStorage`/`sessionStorage`).
- **Rationale:** Mitigates XSS token theft while supporting SSR data fetching in Next.js App Router.
- **Note:** Authentication endpoints and BFF handlers are deferred to Step 3 and Step 9 respectively; no auth code is implemented in Step 2.

## ADR-003: Course Deletion Policy (`Restrict Historical Records`)
- **Decision:** Enforce `onDelete: Restrict` on `Course` relations from `Enrollment`, `Certificate`, `Quiz`, and `Course.instructorId -> User`.
- **Rationale:** Courses with historical enrollments, quiz attempts, or issued certificates must never be hard-deleted; instead, they transition to `CourseStatus.ARCHIVED` to preserve learner transcripts and certificate verification integrity.
- **Note:** Only unused `DRAFT` courses with zero enrollments/certificates/quizzes may be hard-deleted.

## ADR-004: Anonymous Interaction Tracking (`Nullable Interaction.userId`)
- **Decision:** `Interaction.userId` is nullable (`String? @db.Uuid`, `onDelete: SetNull`) to allow anonymous `COURSE_VIEW` and `SEARCH` telemetry before login, as well as preserving historical interaction counts if a user record is anonymized.
- **Rationale:** Supports accurate enrollment conversion metrics (`enrollments / views`) and privacy-conscious anonymous browsing analytics.

## ADR-005: Preventing Duplicate Active Enrollments (Partial Unique Index)
- **Decision:** Enforce uniqueness of active enrollments via a PostgreSQL partial unique index:
  ```sql
  CREATE UNIQUE INDEX uq_enrollments_active_user_course
  ON "Enrollment" ("userId", "courseId")
  WHERE status = 'ACTIVE';
  ```
- **Rationale:** Standard `@@unique([userId, courseId])` in Prisma would block a student from re-enrolling after dropping (`DROPPED`) a course, or complicate historical tracking. A partial unique index strictly guarantees at most one `ACTIVE` enrollment per `(userId, courseId)` at the database engine level while allowing historical `DROPPED` or `COMPLETED` rows.
