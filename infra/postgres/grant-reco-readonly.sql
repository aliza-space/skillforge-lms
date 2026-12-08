-- Idempotent least-privilege read-only permissions for FastAPI recommender (apps/reco).
-- Safe to run repeatedly after Prisma migrations.

ALTER ROLE reco_readonly SET default_transaction_read_only = on;

REVOKE ALL ON SCHEMA public FROM reco_readonly;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM reco_readonly;
GRANT USAGE ON SCHEMA public TO reco_readonly;

-- Strictly scoped SELECT-only privileges for recommendation features & eligibility.
-- Excludes RefreshToken, SearchOutboxEvent, User.email, User.passwordHash, QuizAttempt.answers.
GRANT SELECT ON TABLE
  "Course",
  "CourseSkill",
  "Skill",
  "UserSkill",
  "Enrollment",
  "Progress",
  "Rating",
  "Wishlist",
  "Interaction"
TO reco_readonly;

GRANT SELECT ("id", "name", "role", "isActive") ON TABLE "User" TO reco_readonly;
