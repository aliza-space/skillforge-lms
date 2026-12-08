# API Specification

> **Document Status:** Step 8 Recommendation Gateway & Analytics Implemented — All `/api/v1/*` backend routes (`/health`, `/auth`, `/courses`, `/lessons`, `/enrollments`, `/progress`, `/quizzes`, `/interactions`, `/search`, `/recommend`, `/analytics`), matching Next.js BFF routes, and internal FastAPI `apps/reco` routes are live. Only Step 9 full UI pages and Step 10 full-stack Dockerization remain planned.

## 1. Conventions & Standard Envelopes

- **Public Gateway Base Path (NestJS `apps/api`):** `/api/v1`
- **Internal Recommender Base Path (FastAPI `apps/reco`):** Internal service endpoints accessed **exclusively** by NestJS via `RECO_SERVICE_URL` with `X-Internal-API-Key` header.
- **Authentication:** `Authorization: Bearer <jwt_access_token>` (or `HttpOnly` auth cookie via BFF).

### Standard Pagination Response Format
All paginated list endpoints return:
```json
{
  "data": [],
  "meta": {
    "total": 42,
    "page": 1,
    "limit": 12,
    "totalPages": 4,
    "hasNextPage": true,
    "hasPrevPage": false
  }
}
```

### Standard Error Response Format
All error responses across NestJS (and normalized gateway responses) conform to:
```json
{
  "statusCode": 400,
  "error": "Bad Request",
  "code": "VALIDATION_ERROR",
  "message": ["Validation error details"],
  "path": "/api/v1/courses",
  "timestamp": "2026-12-07T00:00:00.000Z"
}
```

---

## 2. `/auth` — Authentication Endpoints (`/api/v1/auth` & Next.js BFF `/api/auth`)

### NestJS Backend (`/api/v1/auth`)
| Method | Path | Auth / Permission | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/auth/register` | Public (Throttled) | Register a new account (`email`, `password`, `name`, optional `role`). Defaults to `STUDENT`; `INSTRUCTOR` requires valid `instructorInviteCode`; `ADMIN` registration forbidden (`403`). Returns `{ user, tokens }`. |
| `POST` | `/auth/login` | Public (Throttled + Lockout) | Authenticate email/password with brute-force protection (5 failed attempts -> 15m lockout). Returns generic `401` on bad email or password. Returns `{ user, tokens }`. |
| `POST` | `/auth/refresh` | Public (Valid Refresh Token) | Verifies refresh JWT + SHA-256 DB hash, rotates refresh token, and revokes all user sessions on token reuse (`401 REFRESH_TOKEN_REUSED`). Returns `{ user, tokens }`. |
| `POST` | `/auth/logout` | Authenticated (`STUDENT`, `INSTRUCTOR`, `ADMIN`) | Revokes presented `refreshToken` (or all active tokens for the user if omitted). Returns `{ success: true }`. |
| `GET` | `/auth/me` | Authenticated | Returns current user profile, role, and `UserSkill` entries. |

### Next.js BFF Routes (`/api/auth/*` in `apps/web`)
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`, `GET /api/auth/me`.
- Tokens are stored exclusively in `HttpOnly`, `SameSite=Lax` cookies (`fsd2_access_token` at `path=/`, `fsd2_refresh_token` at `path=/api/auth`, `Secure` when `NODE_ENV=production` and `APP_ENV!=development` or `COOKIE_SECURE=true`) and are never returned in JSON bodies to browser JS.
- `GET /api/auth/me` transparently calls `/auth/refresh` on expired access tokens when a valid refresh cookie is present.

---

## 3. `/courses` — Course, Ratings & Wishlist Endpoints (`/api/v1/courses` & Next.js BFF `/api/courses`)

### Implemented in Step 4 (NestJS `/api/v1/courses` + Next.js BFF `/api/courses`)
| Method | Path | Auth / Permission | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/courses` | Public | Paginated list of `PUBLISHED` courses supporting PostgreSQL keyword search (`q`), filters (`category`, `level`, `skill`, `tags`, `minRating`), and sorting (`newest`, `rating`). |
| `GET` | `/courses/manage` | `INSTRUCTOR`, `ADMIN` | Lists `INSTRUCTOR`'s own courses or all courses (`ADMIN`) across `DRAFT`, `PUBLISHED`, and `ARCHIVED` statuses. |
| `GET` | `/courses/:id` | Public (Published) / Owner `INSTRUCTOR` or `ADMIN` (Draft/Archived) | Returns full course detail, skills, and ordered lessons (masking non-preview lesson content for non-enrolled users) and records `COURSE_VIEW`. |
| `POST` | `/courses` | `INSTRUCTOR`, `ADMIN` | Creates a `DRAFT` course with metadata, normalized `tags`, and `CourseSkill` mappings. |
| `PATCH` | `/courses/:id` | Owner `INSTRUCTOR`, `ADMIN` | Updates course metadata, tags, and skill mappings. |
| `POST` | `/courses/:id/publish` | Owner `INSTRUCTOR`, `ADMIN` | Validates completeness (`title`, `description`, `thumbnailUrl`, `category`, active `instructor`, `>= 1` lesson) and transitions status to `PUBLISHED`. |
| `POST` | `/courses/:id/archive` | Owner `INSTRUCTOR`, `ADMIN` | Transitions status to `ARCHIVED`. |
| `DELETE` | `/courses/:id` | Owner `INSTRUCTOR`, `ADMIN` | Hard-deletes unused `DRAFT` courses; archives courses with historical records or published status (ADR-003). |

### Implemented in Step 5 (Ratings & Wishlists)
| Method | Path | Auth / Permission | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/courses/:id/ratings` | Enrolled `STUDENT` / Enrolled User | Create or update user rating (1–5 stars) and comment; recalculates `Course.averageRating` & `ratingsCount` and logs `RATE`. |
| `GET` | `/courses/:id/ratings` | Public (Published) / Owner or `ADMIN` | Paginated course ratings and reviews. |
| `POST` | `/courses/:id/wishlist` | Authenticated (`STUDENT`, `INSTRUCTOR`, `ADMIN`) | Idempotently add published course to user wishlist; logs `WISHLIST_ADD`. |
| `DELETE` | `/courses/:id/wishlist` | Authenticated | Remove course from user wishlist. |
| `GET` | `/courses/wishlist/me` | Authenticated | Paginated list of wishlisted published courses for the authenticated user. |

### Planned for Step 6+
| Method | Path | Auth / Permission | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/courses/:id/modules` | Owner `INSTRUCTOR`, `ADMIN` | Create a curriculum module for a course (optional; courses currently use direct ordered lessons). |

---

## 4. `/enrollments` — Enrollment & Certificate Endpoints (`/api/v1/enrollments` & Next.js BFF `/api/enrollments`) — Implemented in Step 5

| Method | Path | Auth / Permission | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/enrollments` | Authenticated | Enroll current user in a `PUBLISHED` course. Rejects duplicate `ACTIVE` or `COMPLETED` enrollment (`409 Conflict`). Logs `ENROLL`. |
| `GET` | `/enrollments/me` | Authenticated | Paginated list of user's enrollments with `status`, `progressPercent`, and issued `certificate`. |
| `GET` | `/enrollments/course/:courseId` | Owner `INSTRUCTOR`, `ADMIN` | Paginated list of enrollments and completion/certificate status for a course. |
| `DELETE` | `/enrollments/:id` | Enrollment Owner, `ADMIN` | Mark `ACTIVE` enrollment as `DROPPED` (blocks dropping `COMPLETED` enrollments with `400`). |
| `GET` | `/enrollments/:id/certificate` | Enrollment Owner, `ADMIN` | Retrieve or issue completion `Certificate` when 100% of lessons are complete and all required quizzes are passed (`400` otherwise). |

---

## 5. `/lessons` — Lesson Management Endpoints (`/api/v1/lessons` & Next.js BFF `/api/lessons`) — Implemented in Step 4

| Method | Path | Auth / Permission | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/lessons/course/:courseId` | Enrolled User / Owner `INSTRUCTOR` / `ADMIN` (Preview lessons public) | List ordered lessons for a course (non-enrolled users receive `videoUrl`/`textContent` masked for non-preview lessons). |
| `GET` | `/lessons/:id` | Enrolled User / Preview / Owner `INSTRUCTOR` / `ADMIN` | Fetch individual `VIDEO` or Markdown `TEXT` lesson payload. |
| `POST` | `/lessons` | Owner `INSTRUCTOR`, `ADMIN` | Create a `VIDEO` or `TEXT` lesson for a course (`orderIndex` auto-assigned or explicit). |
| `PATCH` | `/lessons/:id` | Owner `INSTRUCTOR`, `ADMIN` | Update lesson title, content, duration, preview flag, or `orderIndex` (atomic swap). |
| `PATCH` | `/lessons/course/:courseId/reorder` | Owner `INSTRUCTOR`, `ADMIN` | Atomically reorder all lessons of a course via `{ lessonIds: string[] }`. |
| `DELETE` | `/lessons/:id` | Owner `INSTRUCTOR`, `ADMIN` | Delete lesson (blocked with `409` if student `Progress` exists) and normalize remaining ordering. |

---

## 6. `/progress` — Lesson & Course Progress Endpoints (`/api/v1/progress` & Next.js BFF `/api/progress`) — Implemented in Step 5

| Method | Path | Auth / Permission | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/progress/enrollment/:enrollmentId` | Enrollment Owner, `ADMIN` | Return all ordered `Progress` records, `progressPercent`, and certificate for an enrollment. |
| `POST` | `/progress/lessons/:lessonId/complete` | Enrolled User | Upsert `Progress(enrollmentId, lessonId)` as completed, recalculate `Enrollment.progressPercent`, emit `LESSON_COMPLETE`, and evaluate course completion / certificate issuance. |
| `PATCH` | `/progress/lessons/:lessonId` | Enrolled User | Update `secondsWatched` and `lastPositionSeconds` for video/text progress tracking. |

---

## 7. `/quizzes` — Quiz & Assessment Endpoints (`/api/v1/quizzes` & Next.js BFF `/api/quizzes`) — Implemented in Step 5

| Method | Path | Auth / Permission | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/quizzes` | Owner `INSTRUCTOR`, `ADMIN` | Create a quiz attached to `courseId` (and optionally `lessonId`) with validated questions and `passThreshold`. |
| `GET` | `/quizzes/course/:courseId` | Enrolled User / Owner `INSTRUCTOR` / `ADMIN` | List quizzes for a course (`correctOptionIndex` stripped for non-owners/students). |
| `GET` | `/quizzes/:id` | Enrolled User / Owner `INSTRUCTOR` / `ADMIN` | Get quiz questions (`correctOptionIndex` omitted for non-owners/students). |
| `PATCH` | `/quizzes/:id` | Owner `INSTRUCTOR`, `ADMIN` | Update quiz questions, `passThreshold`, `isRequired`, or `maxAttempts`. |
| `DELETE` | `/quizzes/:id` | Owner `INSTRUCTOR`, `ADMIN` | Delete quiz (blocked with `409` if `QuizAttempt` records exist). |
| `POST` | `/quizzes/:id/attempts` | Enrolled User | Submit quiz answers; server computes `scorePercent` and `passed`, persists `QuizAttempt`, logs `QUIZ_SUBMIT`, and evaluates course completion / certificate issuance. |
| `GET` | `/quizzes/:id/attempts/me` | Authenticated | View current user's past attempts, scores, and pass status. |

---

## 8. `/interactions` — Telemetry & Interaction Endpoints (`/api/v1/interactions` & Next.js BFF `/api/interactions`) — Implemented in Step 5, Hardened in Step 8

| Method | Path | Auth / Permission | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/interactions` | Authenticated (Anonymous allowed only for `COURSE_VIEW` and `SEARCH`) | Record client telemetry events (`COURSE_VIEW`, `SEARCH`, `RECOMMENDATION_IMPRESSION`, `RECOMMENDATION_CLICK`) deriving `userId` strictly from JWT. Rejects server-lifecycle events (`ENROLL`, `LESSON_COMPLETE`, `QUIZ_SUBMIT`, `COURSE_COMPLETE`, `RATE`, `WISHLIST_ADD`) with `403 FORBIDDEN_INTERACTION_EVENT`. Supports idempotent `clientEventId` and 10s duplicate suppression for recommendation telemetry (`{ ...record, deduplicated }`). |
| `GET` | `/interactions/me` | Authenticated | Paginated list of recent interaction history for the authenticated user. |

---

## 9. `/search` — Course Search & Index Operations (`/api/v1/search` & Next.js BFF `/api/search`) — Implemented in Step 6

| Method | Path | Auth / Permission | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/search/courses` | Public | Query Meilisearch `courses` index (`status = "PUBLISHED"` enforced) with `q`, `category`, `level`, `skills`, `skill`, `tags`, `minRating`, `sort` (`relevance`, `newest`, `rating`), `page`, `limit`. Returns `{ data, meta, facets }`; throws `503` if Meilisearch is down. |
| `POST` | `/search/reindex` | `ADMIN` | Full backfill of all `PUBLISHED` courses from PostgreSQL to Meilisearch and removal of non-published docs (`?async=true` queues on BullMQ). |
| `POST` | `/search/recover` | `ADMIN` | Recovers `PENDING`, `FAILED`, or stale `PROCESSING` `SearchOutboxEvent` records. |
| `GET` | `/search/outbox/stats` | `ADMIN` | Inspects PostgreSQL `SearchOutboxEvent` counts and BullMQ `search-index` queue/failed-job stats. |

---

## 10. `/recommend` — Recommendation Endpoints (Gateway & BFF Implemented in Step 8)

### Architecture & Security Contract
- **NestJS Gateway (`/api/v1/recommend/*`) & Next.js BFF (`/api/recommend/*`):** Browsers and Next.js never call FastAPI directly. NestJS enforces JWT authentication where required, rejects spoofed client `user_id`/`userId` fields (`400 Bad Request` via `forbidNonWhitelisted`), checks `PUBLISHED` status in PostgreSQL before forwarding `/similar`, sends `X-Internal-API-Key` over server-to-server requests (`RECO_TIMEOUT_MS` default `5000ms`), validates downstream JSON schemas, and maps timeouts / 5xx / internal auth errors cleanly to `503 RECO_SERVICE_UNAVAILABLE` without leaking credentials or stack traces.
- **BullMQ `reco-refresh` Cache Invalidation:** Course publish/update/archive/delete, lesson create/delete, enrollment create/complete/drop, rating upsert, and wishlist add/remove enqueue deduplicated `refresh-cache` jobs (`keepLastIfActive: true`, `attempts: 5`, exponential backoff `1000ms`), processed by `RecoRefreshProcessor` invoking `POST /internal/v1/cache/refresh` on `apps/reco`. Routine `COURSE_VIEW`, `SEARCH`, and recommendation clicks do not trigger cache wipes.

### Gateway Routes (`/api/v1/recommend/*` & BFF `/api/recommend/*`) & Internal FastAPI Routes

| Method | Public Gateway / BFF Route | NestJS Auth / Validation | Internal FastAPI Route (`X-Internal-API-Key`) | Request Parameters / Body |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/recommend/user` | Authenticated (`STUDENT`, `INSTRUCTOR`, `ADMIN`); `user_id` derived strictly from `@CurrentUser()` (`400` if supplied) | `/internal/v1/recommend/user` | Query: `limit` (1–50, default `10`), `exclude_enrolled` (default `true`) |
| `GET` | `/recommend/similar` | `@Public()`; checks `course.status === PUBLISHED` in PostgreSQL (`404` otherwise) | `/internal/v1/recommend/similar` | Query: `course_id` (required UUID), `limit` (1–50, default `6`) |
| `GET` | `/recommend/trending` | `@Public()` | `/internal/v1/recommend/trending` | Query: `limit` (1–50, default `10`) |
| `POST` | `/recommend/skillgap` | Authenticated; `userId` derived strictly from `@CurrentUser()` (`400` if supplied) | `/internal/v1/recommend/skillgap` | Body: `{ targetSkills: string[], currentSkills?: string[], targetRole?: string, limit?: number }` |

### Standard Recommendation Response Format
- **`GET /recommend/user`, `GET /recommend/similar?course_id={courseId}`, & `GET /recommend/trending`:**
  ```json
  {
    "strategy": "HYBRID | CONTENT_SIMILARITY | COLD_START | TRENDING",
    "cached": false,
    "generatedAt": "2026-12-07T00:00:00Z",
    "items": [
      {
        "courseId": "uuid",
        "title": "Applied Machine Learning",
        "slug": "applied-machine-learning",
        "category": "Machine Learning",
        "level": "INTERMEDIATE",
        "averageRating": 4.7,
        "ratingsCount": 12,
        "enrollmentsCount": 40,
        "score": 0.91,
        "reason": "Matches your Python and Machine Learning interests",
        "matchedSkills": ["Python", "Scikit-learn"]
      }
    ]
  }
  ```
- **`POST /recommend/skillgap`:**
  ```json
  {
    "strategy": "SKILL_GAP",
    "cached": false,
    "generatedAt": "2026-12-07T00:00:00.000Z",
    "currentSkills": ["Python", "SQL"],
    "targetSkills": ["Python", "SQL", "Docker", "FastAPI"],
    "missingSkills": ["Docker", "FastAPI"],
    "coveragePercent": 50.0,
    "items": [
      {
        "courseId": "uuid",
        "title": "FastAPI & Docker Microservices",
        "level": "INTERMEDIATE",
        "score": 0.95,
        "coveredMissingSkills": ["Docker", "FastAPI"],
        "reason": "Covers 2 of 2 missing target skills"
      }
    ]
  }
  ```

---

## 11. `/analytics` — Analytics Endpoints (`/api/v1/analytics` & Next.js BFF `/api/analytics`) — Implemented in Step 8

All analytics endpoints accept optional UTC ISO-8601 `from` and `to` bounds (validated `from <= to`, maximum span `365` days -> `400 INVALID_DATE_RANGE`), use PostgreSQL aggregations without PII, and cache results in Redis (`ANALYTICS_CACHE_TTL_SECONDS`, default `60s`) strictly **after** authorization/ownership checks pass.

| Method | Path | Auth / Permission | Metrics Returned |
| :--- | :--- | :--- | :--- |
| `GET` | `/analytics/learner/me` | Authenticated (`@CurrentUser()`) | Enrollment counts (`total`, `active`, `completed`, `dropped`), `averageProgressPercent`, quiz pass rate/score, `certificatesCount`, `acquiredSkills[]`. |
| `GET` | `/analytics/courses/:id` | Owner `INSTRUCTOR`, `ADMIN` (`403` otherwise; `ParseUUIDPipe`) | Course metadata (`id`, `title`, `slug`, `status`), `viewsCount`, `interactionViewsCount`, enrollment breakdown, **conversion rate** (`enrollments / views`), **lesson completion rate**, **quiz pass rate & avg score**, rating count/avg & `1..5` distribution, `wishlistCount` (zero learner PII). |
| `GET` | `/analytics/overview` | `ADMIN` (`403` otherwise) | Platform-wide user/course/enrollment breakdowns, `globalLessonCompletionRate`, global quiz pass rate, **recommendation impressions, clicks & CTR %**, and bounded paginated `topCourses` (`page >= 1`, `limit` `1..20`). |
