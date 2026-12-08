# SkillForge LMS: Online Learning and Course Recommendation Platform

A full-stack Learning Management System (LMS) paired with full-text course discovery and a machine-learning recommendation and skill-gap analysis microservice.

Designed for learners, instructors, and platform administrators, SkillForge LMS combines structured course delivery, progress tracking, assessments, and certificates with personalized course recommendations and skill-gap diagnostics.

---

## Key Capabilities

- **Role-Based Access Control (RBAC):** Dedicated workflows for `STUDENT`, `INSTRUCTOR`, and `ADMIN` roles with JWT authentication, refresh token rotation, and `HttpOnly` cookie session management through a Next.js Backend-for-Frontend (BFF).
- **Course Management and Learning Player:** Multi-lesson course authoring (video and text lessons), lesson reordering, enrollment, watch-progress persistence, automatic completion tracking, quizzes with server-side scoring, and printable completion certificates.
- **Full-Text Search and Discovery:** Meilisearch-powered course catalog with faceted filtering, sorting, pagination, and a transactional PostgreSQL outbox with BullMQ background indexing workers.
- **Personalized Recommendations and Skill-Gap Analysis:** A dedicated Python FastAPI microservice (`apps/reco`) using Pandas, NumPy, and Scikit-learn with least-privilege read-only PostgreSQL access (`reco_readonly`) and Redis caching.
- **Analytics Dashboards:** Learner progress, instructor course engagement, and platform-wide overview metrics aggregated from PostgreSQL.
- **Containerized Deployment:** Multi-stage non-root Dockerfiles, network-segmented Docker Compose (`app_network` and `backend_network`), one-shot Prisma migrations, and health/readiness probes.

---

## Screenshots

Place your screenshots inside the `images/` directory using the filenames below to display them automatically:

- **Course Catalog:** `images/catalog.png`
  ![Course Catalog](images/catalog.png)

- **Course Learning Player:** `images/course-player.png`
  ![Course Learning Player](images/course-player.png)

- **Skill-Gap Analyzer:** `images/skill-gap.png`
  ![Skill-Gap Analyzer](images/skill-gap.png)

- **Analytics Dashboard:** `images/analytics.png`
  ![Analytics Dashboard](images/analytics.png)

---

## Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend (`apps/web`)** | Next.js (App Router), React, TypeScript, Tailwind CSS |
| **Backend and API Gateway (`apps/api`)** | NestJS, TypeScript, Prisma ORM, BullMQ |
| **Database** | PostgreSQL 16 (Single Source of Truth) |
| **Recommendation Microservice (`apps/reco`)** | Python 3.12, FastAPI, Pandas, NumPy, Scikit-learn |
| **Search and Discovery** | Meilisearch |
| **Cache and Background Queues** | Redis 7 |
| **Containerization** | Docker, Docker Compose |

---

## Architecture and Request Flow

1. **Browser to Next.js (`apps/web`):** Renders the UI and routes all client requests through same-origin `/api/*` BFF endpoints.
2. **Next.js to NestJS (`apps/api`):** All API traffic flows through NestJS `/api/v1/*` with JWT / `HttpOnly` cookie authentication and RBAC enforcement.
3. **NestJS to PostgreSQL (Prisma):** Transactional source of truth for users, courses, lessons, enrollments, progress, quizzes, certificates, ratings, wishlists, skills, and interaction telemetry.
4. **NestJS to FastAPI (`apps/reco`):** Authenticated gateway routes (`/api/v1/recommend/user`, `/api/v1/recommend/similar`, `/api/v1/recommend/trending`, `/api/v1/recommend/skillgap`) delegate computation to internal FastAPI endpoints secured with `X-Internal-API-Key`.
5. **Redis and BullMQ:** Caches recommendation responses and executes background search-indexing, recommendation-refresh, and analytics jobs.
6. **Meilisearch:** Serves fast full-text and faceted course discovery.

---

## Repository Structure

```text
.
├── apps/
│   ├── web/                 # Next.js App Router frontend and BFF proxy routes
│   ├── api/                 # NestJS API gateway, Prisma schema, BullMQ workers
│   └── reco/                # FastAPI recommendation and skill-gap microservice
├── infra/                   # Infrastructure configs (postgres, redis, meilisearch)
├── docs/                    # Architecture, database, API, and setup documentation
├── images/                  # Project screenshots linked in this README
├── docker-compose.yml       # Full-stack local/staging orchestration
├── docker-compose.prod.yml  # Production compose overrides
├── .env.example             # Safe environment variable template
└── .gitignore               # Git exclusion rules
```

---

## Prerequisites

- **Docker** and **Docker Compose**
- **Node.js** 22.x and **npm** 10.x (for local development outside Docker)
- **Python** 3.12 (containerized in `apps/reco/Dockerfile`; optional on host)

---

## Quick Start (Docker Compose)

1. **Clone the repository and create your `.env` file:**

   ```bash
   cp .env.example .env
   ```

   Update `.env` with secure, unique values for database passwords, JWT secrets, Meilisearch master key, and internal API keys. Never commit `.env` to version control.

2. **Start the full stack:**

   ```bash
   docker compose up -d --build --wait
   ```

3. **Optional: Seed sample development data:**

   ```bash
   docker compose --profile seed run --rm seed
   ```

4. **Access the application:**

   - **Frontend:** `http://localhost:3000`
   - **API Gateway:** `http://localhost:3001/api/v1`
   - **Meilisearch:** `http://localhost:7700`

---

## Documentation

Detailed technical documentation is available in [`docs/`](./docs):

- [Project Overview](./docs/PROJECT_OVERVIEW.md)
- [System Architecture](./docs/SYSTEM_ARCHITECTURE.md)
- [Database Design](./docs/DATABASE_DESIGN.md)
- [API Specification](./docs/API_SPECIFICATION.md)
- [Environment Setup](./docs/ENVIRONMENT_SETUP.md)
- [Development Guidelines](./docs/DEVELOPMENT_GUIDELINES.md)
