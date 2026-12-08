# Development Guidelines

> **Document Status:** Audited Engineering Standards (Step 1 Audit) — Enforced from Step 2 onward.

## 1. Repository & Folder Structure

```text
FSD 2/
├── apps/
│   ├── web/        # Next.js + React + TypeScript + Tailwind CSS
│   ├── api/        # NestJS + TypeScript + Prisma ORM
│   └── reco/       # Python + FastAPI + Pandas + NumPy + Scikit-learn
├── infra/          # Reverse proxy, DB init scripts, Docker/infra configs
├── docs/           # All project architecture, API, DB, and process documentation
├── docker-compose.yml
├── .env.example
├── .gitignore
└── README.md
```

- Keep domain modules self-contained inside their respective app folders.
- `apps/web` must communicate **only** with `apps/api` (`/api/v1/*`); never bypass `apps/api` to talk directly to PostgreSQL, Redis, Meilisearch, or `apps/reco`.

---

## 2. Naming Conventions

| Artifact | Convention | Example |
| :--- | :--- | :--- |
| TypeScript files (NestJS) | `kebab-case` with role suffix | `courses.controller.ts`, `jwt-auth.guard.ts` |
| React components (Next.js) | `PascalCase.tsx` (App Router files lowercase) | `CourseCard.tsx`, `page.tsx` |
| Python files (FastAPI) | `snake_case.py` | `skill_gap_service.py`, `similarity_model.py` |
| TypeScript types / classes | `PascalCase` | `CreateCourseDto`, `UserRole` |
| Variables & functions (TS) | `camelCase` | `calculateProgressPercent` |
| Variables & functions (Python) | `snake_case` | `compute_cosine_similarity` |
| Environment variables | `UPPER_SNAKE_CASE` with service prefix | `POSTGRES_*`, `REDIS_*`, `MEILI_*`, `JWT_*`, `RECO_*`, `NEXT_PUBLIC_*` |
| Canonical user roles | `UPPER_SNAKE_CASE` enum | `STUDENT`, `INSTRUCTOR`, `ADMIN` |
| REST endpoints | Plural `kebab-case` nouns (plus canonical `/recommend/*`) | `/api/v1/quizzes`, `/api/v1/recommend/skillgap` |
| BullMQ queues | `kebab-case` | `search-index`, `reco-refresh`, `analytics-events` |
| Prisma models | `PascalCase` | `Course`, `Progress`, `QuizAttempt`, `Wishlist` |

---

## 3. Coding Standards

### TypeScript (`apps/web` & `apps/api`)
- Enable `"strict": true` in `tsconfig.json`; disallow implicit `any`.
- Format and lint with Prettier and ESLint before committing.
- Keep controllers thin: DTO validation in controllers, business rules in services, persistence in Prisma services/repositories.

### Python (`apps/reco`)
- Require Python 3.11+ type annotations on all functions and Pydantic v2 models for all request/response contracts.
- Format and lint with `ruff` (or `black` + `flake8`).
- Isolate ML feature engineering and matrix scoring from FastAPI router definitions for straightforward `pytest` unit testing.

---

## 4. API Validation & Response Envelopes

- **NestJS (`apps/api`):** Enable global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`. Use `class-validator` and `class-transformer` on every DTO.
- **FastAPI (`apps/reco`):** Validate all query/body payloads via Pydantic v2 models.
- **Next.js (`apps/web`):** Validate form inputs client-side (e.g., Zod) and consume the standard API envelopes defined in `API_SPECIFICATION.md` (`{ data, meta }` for pagination; `{ statusCode, error, code, message, path, timestamp }` for errors).
- **Never** leak raw stack traces, SQL errors, or credentials in HTTP responses.

---

## 5. Authentication & Authorization Rules

- Hash passwords with `bcrypt` or `argon2` (never plaintext).
- Issue short-lived JWT access tokens (`15m`, `JWT_ACCESS_SECRET`) + rotated hashed refresh tokens (`7d`, `JWT_REFRESH_SECRET`) stored in PostgreSQL `RefreshToken`.
- Never store JWTs in browser `localStorage` or `sessionStorage`; use `HttpOnly` cookies / Next.js BFF pattern.
- Enforce role guards (`@Roles('STUDENT' | 'INSTRUCTOR' | 'ADMIN')`) and resource ownership checks (e.g., course updates, quiz creation, course analytics restricted to owner `INSTRUCTOR` or `ADMIN`).
- Protect `apps/reco` internal routes with `X-Internal-API-Key` verified against `RECO_INTERNAL_API_KEY`.

---

## 6. Testing Requirements

Every implementation step must pass its relevant verification before moving forward:
- **Lint & Typecheck:** `tsc --noEmit`, ESLint, `ruff` / `mypy` (when configured).
- **Build:** `npm run build` for `apps/api` and `apps/web`.
- **Unit & Integration Tests:** Jest/Supertest for NestJS modules (auth, enrollment uniqueness, quiz scoring, progress completion, gateway caching), `pytest` for FastAPI recommendation math & cold-start fallbacks.
- **Database Verification:** `npx prisma validate` and migration application checks against PostgreSQL.
- Never claim tests passed unless executed after the final edit.

---

## 7. Git & Secret Hygiene

- Use **Conventional Commits**: `feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:`.
- Branch naming: `feat/<step-or-feature>`, `fix/<issue>`, `docs/<topic>`.
- **Never** commit `.env`, `.env.local`, API keys, database dumps, `node_modules/`, or `.venv/`.
- Keep `.env.example` synchronized whenever a new environment variable is introduced.
