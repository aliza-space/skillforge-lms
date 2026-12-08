# Project Overview

> **Document Status:** Audited Specification (Step 1 Audit) — Application source code, database migrations, and APIs have NOT been implemented yet.

## 1. Project Objective

Build a full-stack **Online Learning & Course Recommendation Platform** combining a transactional Learning Management System (LMS) with fast full-text course discovery and a machine-learning recommendation and skill-gap analysis engine.

The platform enables students to discover courses, wishlist and enroll in them, consume video and text lessons, complete quizzes with automated scoring, earn course completion certificates, submit ratings and reviews, and receive personalized, similar-course, skill-gap, and cold-start recommendations.

---

## 2. Problem Statement

Traditional online learning platforms often suffer from:
- **Catalog Overload & Poor Discovery:** Students struggle to find relevant courses matching their skill level and learning goals using basic keyword search alone.
- **Static Learning Paths:** Catalogs rarely adapt to a learner's existing skills, completed history, quiz performance, or explicit skill gaps.
- **Disconnected Telemetry:** Signals such as course views, recommendation impressions/clicks, enrollments, lesson completions, and quiz pass rates are often isolated from personalization and analytics pipelines.

This platform solves these problems by unifying a PostgreSQL-backed NestJS LMS core with Meilisearch discovery, Redis caching/background jobs, and a Python/FastAPI recommendation microservice.

---

## 3. Target Users & Roles

| Role | Canonical Enum | Description | Primary Workflows |
| :--- | :--- | :--- | :--- |
| **Student** | `STUDENT` | Learner acquiring skills and completing courses. | Register/login, search/filter courses, manage wishlist, enroll, watch video/read text lessons, track progress, take quizzes, earn certificates, rate/review courses, view personalized & skill-gap recommendations. |
| **Instructor** | `INSTRUCTOR` | Educator authoring and managing course content. | Create/edit/publish/archive courses, organize modules and video/text lessons, create quizzes with pass thresholds, tag course skills, view course analytics (views, conversion, completion, quiz pass rate). |
| **Administrator** | `ADMIN` | Platform operator governing catalog and system health. | Moderate users and courses, manage global skill taxonomy, trigger search re-indexing, inspect platform-wide analytics including recommendation impressions and clicks. |

---

## 4. Core Functional Requirements

### 4.1 Authentication & Authorization
- Student (and instructor) registration and login.
- Stateless JWT access tokens paired with rotated refresh tokens.
- Role-based access control (RBAC) enforcing `STUDENT`, `INSTRUCTOR`, and `ADMIN` permissions plus resource ownership checks.

### 4.2 Course Management & Discovery
- Course creation, editing, publishing (`PUBLISHED`), draft staging (`DRAFT`), and archiving (`ARCHIVED`).
- Categorization, difficulty levels (`BEGINNER`, `INTERMEDIATE`, `ADVANCED`), and skill tags.
- Course wishlist saving/removal per student.
- Course ratings (1–5) and text reviews (one rating per user per course).
- Full-text, typo-tolerant search and faceted filtering powered by Meilisearch.

### 4.3 Learning, Assessment & Completion
- Course enrollment lifecycle (`ACTIVE`, `COMPLETED`, `DROPPED`) preventing duplicate active enrollments.
- Curriculum management supporting ordered modules and **video and text lessons**.
- Per-lesson progress tracking (`Progress`) and automatic course completion calculation.
- **Quiz creation and submission** (course-level or lesson-level) with **automated scoring and configurable pass thresholds**.
- **Course completion & Certificates** issued when completion and quiz pass criteria are satisfied.

### 4.4 Personalization & Recommendations
- **Home page personalized recommendations** (`GET /recommend/user`).
- **Similar course recommendations** (`GET /recommend/similar?course_id={courseId}`).
- **Skill-gap recommendations** comparing current vs. target skills (`POST /recommend/skillgap`).
- **Cold-start recommendations** for new users with sparse or zero interaction history (popularity, rating, and skill-tag fallbacks).
- **Recommendation interaction tracking** logging recommendation impressions and clicks for evaluation and model feedback.

### 4.5 Analytics & Telemetry
- **Course views** tracking and trend reporting.
- **Enrollment conversion** rate (views vs. enrollments).
- **Lesson completion** rates and drop-off visibility.
- **Quiz pass rate** and average score metrics.
- **Recommendation impressions and clicks** (CTR and engagement tracking).

---

## 5. Expected Outcomes

- **Strict Architectural Separation:** Next.js communicates only with NestJS; NestJS owns PostgreSQL persistence via Prisma and gates FastAPI recommendation access; Redis powers caching and BullMQ jobs; Meilisearch serves search queries.
- **Consistent Data & API Contracts:** Full alignment across Prisma entities, NestJS DTOs, FastAPI Pydantic schemas, and Next.js TypeScript types.
- **Auditable, Measurable Learning Experience:** Verified progress, automated quiz grading, verifiable completion certificates, and telemetry-backed personalization.
