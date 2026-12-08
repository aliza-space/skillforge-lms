# Database Design

> **Document Status:** Step 6 Implemented — Prisma schema (`apps/api/prisma/schema.prisma`) plus migrations `20261206195056_init` and `20261206203614_add_search_outbox` (`SearchOutboxEvent`) have been generated and applied.

> **Clarifications (Step 2):**
> - Adopted conservative architectural decisions are recorded in [ARCHITECTURE_DECISIONS.md](./ARCHITECTURE_DECISIONS.md).
> - Field/relation alignments implemented in `schema.prisma`: `User.name`, direct `Lesson.courseId` (with optional `Lesson.moduleId`), `Rating.stars` (with DB `CHECK 1..5`) & `Rating.comment`, `Progress.secondsWatched`, `Quiz.passThreshold` & `Quiz.isRequired`, and nullable `Interaction.userId` for anonymous view/search tracking.

## 1. Design Principles

- **PostgreSQL** is the single source of truth for all transactional, learning, assessment, and interaction data.
- **Prisma ORM** inside `apps/api` manages schema definitions, migrations, and typed queries.
- All primary keys use `UUID` (`@default(uuid())`) and UTC timestamps (`createdAt`, `updatedAt`).
- Every required entity below is explicitly constrained to guarantee referential integrity and prevent duplicate records.

---

## 2. Entity Relationship Diagram

```mermaid
erDiagram
    User ||--o{ RefreshToken : "holds"
    User ||--o{ Course : "instructs"
    User ||--o{ Enrollment : "enrolls in"
    User ||--o{ Rating : "submits"
    User ||--o{ Wishlist : "saves"
    User ||--o{ UserSkill : "has"
    User ||--o{ Interaction : "generates"
    User ||--o{ QuizAttempt : "attempts"
    User ||--o{ Certificate : "earns"

    Course ||--o{ CourseModule : "contains"
    CourseModule ||--o{ Lesson : "contains"
    Course ||--o{ Enrollment : "tracks"
    Course ||--o{ Rating : "receives"
    Course ||--o{ Wishlist : "saved in"
    Course ||--o{ CourseSkill : "teaches"
    Course ||--o{ Quiz : "includes"
    Course ||--o{ Interaction : "referenced by"
    Course ||--o{ Certificate : "awarded for"

    Lesson ||--o{ Progress : "tracked in"
    Lesson ||--o{ Quiz : "optionally attached to"
    Enrollment ||--o{ Progress : "records"
    Enrollment ||--o| Certificate : "issues"

    Quiz ||--o{ QuizAttempt : "attempted via"
    Skill ||--o{ CourseSkill : "tagged on"
    Skill ||--o{ UserSkill : "assigned to"
```

---

## 3. Core Entities & Schema Specifications

### 3.1 `User` & `RefreshToken`
- **`User`**
  - Fields: `id` (UUID PK), `email` (unique), `passwordHash`, `name`, `role` (`STUDENT` | `INSTRUCTOR` | `ADMIN`, default `STUDENT`), `bio` (nullable), `avatarUrl` (nullable), `isActive` (boolean, default `true`), `createdAt`, `updatedAt`.
- **`RefreshToken`**
  - Fields: `id` (UUID PK), `userId` (FK -> `User.id`), `tokenHash` (unique), `expiresAt`, `revokedAt` (nullable), `createdAt`.

### 3.2 `Course`, `CourseModule` & `Lesson`
- **`Course`**
  - Fields: `id` (UUID PK), `instructorId` (FK -> `User.id`), `title`, `slug` (unique), `description`, `category`, `level` (`BEGINNER` | `INTERMEDIATE` | `ADVANCED`), `language` (default `"en"`), `thumbnailUrl` (nullable), `estimatedMinutes`, `status` (`DRAFT` | `PUBLISHED` | `ARCHIVED`, default `DRAFT`), `averageRating` (float, default `0`), `ratingsCount` (int, default `0`), `enrollmentsCount` (int, default `0`), `viewsCount` (int, default `0`), `publishedAt` (nullable), `createdAt`, `updatedAt`.
  - **Constraint:** Every course must reference a valid instructor (`User` via `instructorId`).
- **`CourseModule`**
  - Fields: `id` (UUID PK), `courseId` (FK -> `Course.id`), `title`, `description` (nullable), `orderIndex` (int), `createdAt`, `updatedAt`.
  - Constraint: `@@unique([courseId, orderIndex])`.
- **`Lesson`**
  - Fields: `id` (UUID PK), `courseId` (FK -> `Course.id`, required), `moduleId` (FK -> `CourseModule.id`, optional/nullable), `title`, `contentType` (`VIDEO` | `TEXT`), `videoUrl` (nullable), `textContent` (nullable), `durationSeconds` (int), `orderIndex` (int), `isPreview` (boolean, default `false`), `createdAt`, `updatedAt`.
  - Constraint: `@@unique([courseId, orderIndex])`.
  - Note: Lesson quizzes are modeled via `Quiz.lessonId` referencing `Lesson.id` rather than overloading lesson content types.

### 3.3 `Enrollment`, `Progress` & `Certificate`
- **`Enrollment`**
  - Fields: `id` (UUID PK), `userId` (FK -> `User.id`), `courseId` (FK -> `Course.id`), `status` (`ACTIVE` | `COMPLETED` | `DROPPED`, default `ACTIVE`), `progressPercent` (float, default `0`), `enrolledAt`, `completedAt` (nullable), `lastAccessedAt` (nullable).
  - **Constraint (Duplicate Active Enrollment Prevention):** Partial unique index in PostgreSQL (applied in `20261206195056_init/migration.sql`):
    ```sql
    CREATE UNIQUE INDEX "uq_enrollments_active_user_course"
    ON "Enrollment" ("userId", "courseId")
    WHERE status = 'ACTIVE';
    ```
    *(Implemented via custom SQL in the initial Prisma migration so a student cannot hold two `ACTIVE` enrollments for the same course, while preserving re-enrollment support if a prior enrollment was `DROPPED`.)*
- **`Progress`**
  - Fields: `id` (UUID PK), `enrollmentId` (FK -> `Enrollment.id`), `lessonId` (FK -> `Lesson.id`), `isCompleted` (boolean, default `false`), `watchTimeSeconds` (int, default `0`), `lastPositionSeconds` (int, default `0`), `completedAt` (nullable), `updatedAt`.
  - **Constraints:**
    - Valid foreign-key relations to both `Enrollment` and `Lesson`.
    - `@@unique([enrollmentId, lessonId])` preventing duplicate progress records for the same enrollment and lesson.
- **`Certificate`**
  - Fields: `id` (UUID PK), `enrollmentId` (unique FK -> `Enrollment.id`), `userId` (FK -> `User.id`), `courseId` (FK -> `Course.id`), `certificateCode` (unique), `issuedAt`, `verificationUrl` (nullable).
  - Constraint: `@@unique([userId, courseId])` (one certificate per completed user-course pair).

### 3.4 `Quiz` & `QuizAttempt`
- **`Quiz`**
  - Fields: `id` (UUID PK), `courseId` (FK -> `Course.id`, required), `lessonId` (FK -> `Lesson.id`, optional/nullable), `title`, `description` (nullable), `questions` (JSONB array of `{ id, prompt, options, correctOptionIndex, points }`), `passingScorePercent` (int, e.g. `70`), `maxAttempts` (int, nullable), `isRequiredForCompletion` (boolean, default `true`), `createdAt`, `updatedAt`.
  - **Constraint:** Valid required relation to `Course` and optional relation to `Lesson`.
- **`QuizAttempt`**
  - Fields: `id` (UUID PK), `quizId` (FK -> `Quiz.id`), `userId` (FK -> `User.id`), `answers` (JSONB), `scorePercent` (float), `passed` (boolean), `attemptNumber` (int), `startedAt`, `submittedAt`.
  - **Constraint:** Valid foreign-key relations to both `Quiz` and `User`.

### 3.5 `Rating` & `Wishlist`
- **`Rating`**
  - Fields: `id` (UUID PK), `userId` (FK -> `User.id`), `courseId` (FK -> `Course.id`), `rating` (int, check `1..5`), `reviewText` (nullable), `createdAt`, `updatedAt`.
  - **Constraint:** `@@unique([userId, courseId])` preventing duplicate ratings by the same user for the same course (updates overwrite the existing record).
- **`Wishlist`**
  - Fields: `id` (UUID PK), `userId` (FK -> `User.id`), `courseId` (FK -> `Course.id`), `createdAt`.
  - **Constraint:** `@@unique([userId, courseId])` preventing duplicate wishlist entries per user and course.

- **`SearchOutboxEvent`** *(Added in Step 6 — `20261206203614_add_search_outbox`)*
  - Fields: `id` (UUID PK), `courseId` (UUID), `action` (`UPSERT` | `DELETE`), `status` (`PENDING` | `PROCESSING` | `PROCESSED` | `FAILED`), `attempts` (int), `lastError` (nullable), `createdAt`, `processedAt` (nullable), `updatedAt`.
  - Indexes: `@@index([status, createdAt])`, `@@index([courseId, status])`.
  - Purpose: Guarantees transactional consistency between PostgreSQL mutations and asynchronous BullMQ/Meilisearch indexing.

### 3.6 `Skill`, `CourseSkill`, `UserSkill` & `Interaction`
- **`Skill`**
  - Fields: `id` (UUID PK), `name` (unique), `slug` (unique), `category`, `description` (nullable).
- **`CourseSkill`**
  - Fields: `courseId` (FK -> `Course.id`), `skillId` (FK -> `Skill.id`), `weight` (float, default `1.0`), `targetLevel` (`BEGINNER` | `INTERMEDIATE` | `ADVANCED`).
  - Constraint: `@@id([courseId, skillId])`.
- **`UserSkill`**
  - Fields: `userId` (FK -> `User.id`), `skillId` (FK -> `Skill.id`), `proficiencyLevel` (`BEGINNER` | `INTERMEDIATE` | `ADVANCED`), `source` (`SELF_REPORTED` | `EARNED_FROM_COURSE`), `updatedAt`.
  - Constraint: `@@id([userId, skillId])`.
- **`Interaction`**
  - Fields: `id` (UUID PK), `userId` (FK -> `User.id`, nullable for anonymous views/searches if supported, or required for authenticated tracking), `courseId` (FK -> `Course.id`, nullable for search queries), `eventType` (`COURSE_VIEW` | `SEARCH` | `ENROLL` | `LESSON_COMPLETE` | `QUIZ_SUBMIT` | `COURSE_COMPLETE` | `RATE` | `WISHLIST_ADD` | `RECOMMENDATION_IMPRESSION` | `RECOMMENDATION_CLICK`), `source` (nullable string, e.g., `"home_user"`, `"similar_courses"`, `"skillgap"`, `"search"`), `metadata` (JSONB, nullable), `createdAt` (timestamp).
  - **Constraint:** Validated enum `eventType` and indexed `createdAt` timestamp for analytics and recommendation pipelines.

---

## 4. Database Indexing Strategy

| Table | Index / Constraint | Type | Purpose |
| :--- | :--- | :--- | :--- |
| `users` | `(email)` | Unique | Fast login and duplicate email prevention |
| `refresh_tokens` | `(user_id, revoked_at)` | B-Tree | Active session lookup & revocation |
| `courses` | `(status, category, level)` | Composite B-Tree | Catalog filtering |
| `courses` | `(instructor_id)` | B-Tree | Instructor course dashboard queries |
| `enrollments` | `(user_id, course_id) WHERE status = 'ACTIVE'` | Partial Unique | Prevent duplicate active enrollments |
| `enrollments` | `(user_id, status)` / `(course_id, status)` | B-Tree | Student & instructor enrollment lists |
| `progress` | `(enrollment_id, lesson_id)` | Unique | Idempotent progress tracking & uniqueness |
| `ratings` | `(user_id, course_id)` | Unique | Prevent duplicate user-course ratings |
| `ratings` | `(course_id, created_at)` | B-Tree | Paginated course reviews |
| `wishlists` | `(user_id, course_id)` | Unique | Prevent duplicate wishlist entries |
| `quizzes` | `(course_id)` / `(lesson_id)` | B-Tree | Fetch course & lesson quizzes |
| `quiz_attempts` | `(user_id, quiz_id, submitted_at)` | B-Tree | Attempt history & pass-rate analytics |
| `interactions` | `(user_id, created_at)` | B-Tree | User history & recommendation features |
| `interactions` | `(course_id, event_type, created_at)` | B-Tree | Course views, conversion, impression/click analytics |
| `interactions` | `(event_type, created_at)` | B-Tree | Platform-wide recommendation CTR & event aggregation |

---

## 5. Technical Audit Checklist Verification

1. `Progress` has valid relations to `Enrollment` and `Lesson`: **Verified** (`enrollmentId`, `lessonId`).
2. `Rating` prevents duplicate ratings per `(userId, courseId)`: **Verified** (`@@unique([userId, courseId])`).
3. `Wishlist` prevents duplicate entries per `(userId, courseId)`: **Verified** (`@@unique([userId, courseId])`).
4. `Progress` prevents duplicate records per `(enrollmentId, lessonId)`: **Verified** (`@@unique([enrollmentId, lessonId])`).
5. `Course` has `DRAFT`, `PUBLISHED`, `ARCHIVED` status enum: **Verified**.
6. `Course` has `User`/`Instructor` relationship (`instructorId`): **Verified**.
7. `Quiz` has required `Course` and optional `Lesson` relationships: **Verified**.
8. `QuizAttempt` has valid `Quiz` and `User` relationships: **Verified**.
9. `Interaction` supports structured `eventType` and `createdAt` timestamp: **Verified**.
10. Appropriate database indexes documented: **Verified**.
11. `Enrollment` prevents duplicate active enrollments per `(userId, courseId)`: **Verified** (partial unique index `WHERE status = 'ACTIVE'`).

---

## 6. Unresolved Schema Details (To Be Confirmed in Step 2 / Prisma Init)

- Exact cascade delete rules (`Restrict` vs `Cascade`) when an `ARCHIVED` course still has historical `Enrollment` or `Certificate` records (recommended: `Restrict` hard-deletes on courses with enrollments; use `ARCHIVED` status instead).
- Whether `Interaction.userId` should allow `NULL` for anonymous public course-view events or track an anonymous `sessionId` in `metadata`.
