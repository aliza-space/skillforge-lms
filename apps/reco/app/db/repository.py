from __future__ import annotations

import logging
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any, Protocol

from psycopg import Cursor
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from app.engine.types import (
    CatalogSnapshot,
    CourseRecord,
    CourseSkillRecord,
    InteractionAffinityRow,
    UserContext,
    UserSkillRecord,
)

logger = logging.getLogger(__name__)

_INTERACTION_EVENT_WEIGHTS: dict[str, float] = {
    "COURSE_COMPLETE": 1.5,
    "QUIZ_SUBMIT": 1.0,
    "LESSON_COMPLETE": 0.75,
    "ENROLL": 1.0,
    "WISHLIST_ADD": 0.75,
    "RECOMMENDATION_CLICK": 0.5,
    "COURSE_VIEW": 0.25,
}


class RecoDataRepository(Protocol):
    """Protocol for read-only recommendation data retrieval (DB or test doubles)."""

    def check_health(self) -> bool: ...

    def fetch_published_course_ids(self) -> frozenset[str]: ...

    def fetch_catalog_snapshot(self) -> CatalogSnapshot: ...

    def fetch_user_context(self, user_id: str) -> UserContext: ...

    def is_course_published(self, course_id: str) -> bool: ...

    def close(self) -> None: ...


class PostgresRecoRepository:
    """Least-privilege read-only PostgreSQL repository backed by psycopg connection pool."""

    def __init__(self, database_url: str) -> None:
        self._pool = ConnectionPool(
            conninfo=database_url,
            min_size=1,
            max_size=8,
            timeout=5.0,
            kwargs={"options": "-c default_transaction_read_only=on"},
            open=True,
        )

    def close(self) -> None:
        self._pool.close()

    def check_health(self) -> bool:
        try:
            with self._pool.connection() as conn, conn.cursor() as cur:
                cur.execute("SELECT 1")
                row = cur.fetchone()
                return bool(row and row[0] == 1)
        except Exception as exc:
            logger.warning(
                "PostgreSQL readiness check failed", extra={"reason": type(exc).__name__}
            )
            return False

    def is_course_published(self, course_id: str) -> bool:
        sql = """
            SELECT 1
            FROM "Course" c
            JOIN "User" u ON u.id = c."instructorId"
            WHERE c.id = %s::uuid
              AND c.status = 'PUBLISHED'
              AND u."isActive" = true
            LIMIT 1
        """
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(sql, (course_id,))
            return cur.fetchone() is not None

    def fetch_published_course_ids(self) -> frozenset[str]:
        sql = """
            SELECT c.id::text
            FROM "Course" c
            JOIN "User" u ON u.id = c."instructorId"
            WHERE c.status = 'PUBLISHED'
              AND u."isActive" = true
        """
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(sql)
            return frozenset(row[0] for row in cur.fetchall())

    def fetch_catalog_snapshot(self) -> CatalogSnapshot:
        now = datetime.now(UTC)
        recent_cutoff = now - timedelta(days=30)

        with self._pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                SELECT
                    c.id::text AS id,
                    c.title,
                    c.subtitle,
                    c.slug,
                    c.description,
                    c.category,
                    c.tags,
                    c.level::text AS level,
                    c.language,
                    c."estimatedMinutes" AS estimated_minutes,
                    c."averageRating" AS average_rating,
                    c."ratingsCount" AS ratings_count,
                    c."enrollmentsCount" AS enrollments_count,
                    c."viewsCount" AS views_count,
                    c."publishedAt" AS published_at,
                    c."createdAt" AS created_at,
                    u.name AS instructor_name,
                    COALESCE(ri.recent_count, 0)::int AS recent_interactions_count
                FROM "Course" c
                JOIN "User" u ON u.id = c."instructorId"
                LEFT JOIN (
                    SELECT "courseId", COUNT(*)::int AS recent_count
                    FROM "Interaction"
                    WHERE "courseId" IS NOT NULL
                      AND "createdAt" >= %s
                      AND "eventType" IN (
                        'COURSE_VIEW',
                        'ENROLL',
                        'LESSON_COMPLETE',
                        'COURSE_COMPLETE',
                        'RATE',
                        'WISHLIST_ADD',
                        'RECOMMENDATION_CLICK'
                      )
                    GROUP BY "courseId"
                ) ri ON ri."courseId" = c.id
                WHERE c.status = 'PUBLISHED'
                  AND u."isActive" = true
                ORDER BY c.id ASC
                """,
                (recent_cutoff,),
            )
            course_rows = cur.fetchall()

            course_ids = [row["id"] for row in course_rows]
            skills_by_course: dict[str, list[CourseSkillRecord]] = defaultdict(list)

            if course_ids:
                cur.execute(
                    """
                    SELECT
                        cs."courseId"::text AS course_id,
                        s.id::text AS skill_id,
                        s.slug,
                        s.name,
                        s.category,
                        cs.weight,
                        cs."targetLevel"::text AS target_level
                    FROM "CourseSkill" cs
                    JOIN "Skill" s ON s.id = cs."skillId"
                    WHERE cs."courseId" = ANY(%s::uuid[])
                    ORDER BY cs."courseId" ASC, s.slug ASC
                    """,
                    (course_ids,),
                )
                for srow in cur.fetchall():
                    skills_by_course[srow["course_id"]].append(
                        CourseSkillRecord(
                            skill_id=srow["skill_id"],
                            slug=srow["slug"],
                            name=srow["name"],
                            category=srow["category"],
                            weight=float(srow["weight"]),
                            target_level=srow["target_level"],
                        )
                    )

            affinities = self._fetch_collaborative_affinities(cur, course_ids)

        courses = tuple(
            CourseRecord(
                id=row["id"],
                title=row["title"],
                subtitle=row["subtitle"],
                slug=row["slug"],
                description=row["description"],
                category=row["category"],
                tags=tuple(row["tags"] or ()),
                level=row["level"],
                language=row["language"],
                estimated_minutes=int(row["estimated_minutes"]),
                average_rating=float(row["average_rating"]),
                ratings_count=int(row["ratings_count"]),
                enrollments_count=int(row["enrollments_count"]),
                views_count=int(row["views_count"]),
                recent_interactions_count=int(row["recent_interactions_count"]),
                published_at=row["published_at"],
                created_at=row["created_at"],
                instructor_name=row["instructor_name"],
                skills=tuple(skills_by_course.get(row["id"], ())),
            )
            for row in course_rows
        )

        return CatalogSnapshot(
            courses=courses,
            affinities=affinities,
            generated_at=now,
        )

    def _fetch_collaborative_affinities(
        self,
        cur: Cursor[dict[str, Any]],
        published_course_ids: list[str],
    ) -> tuple[InteractionAffinityRow, ...]:
        if not published_course_ids:
            return ()

        # Combine enrollments, ratings, wishlists, and non-anonymous interactions for CF
        scores: dict[tuple[str, str], float] = defaultdict(float)

        cur.execute(
            """
            SELECT
                e."userId"::text AS user_id,
                e."courseId"::text AS course_id,
                e.status::text AS status,
                e."progressPercent" AS progress_percent
            FROM "Enrollment" e
            WHERE e."courseId" = ANY(%s::uuid[])
            ORDER BY e."startedAt" ASC
            """,
            (published_course_ids,),
        )
        for row in cur.fetchall():
            key = (row["user_id"], row["course_id"])
            status = row["status"]
            if status == "COMPLETED":
                scores[key] = max(scores[key], 4.0)
            elif status == "ACTIVE":
                scores[key] = max(scores[key], 2.5 + 1.5 * (float(row["progress_percent"]) / 100.0))
            elif status == "DROPPED" and scores[key] == 0.0:
                scores[key] = -0.5

        cur.execute(
            """
            SELECT
                r."userId"::text AS user_id,
                r."courseId"::text AS course_id,
                r.stars
            FROM "Rating" r
            WHERE r."courseId" = ANY(%s::uuid[])
            """,
            (published_course_ids,),
        )
        for row in cur.fetchall():
            key = (row["user_id"], row["course_id"])
            scores[key] += float(row["stars"] - 3) * 1.0

        cur.execute(
            """
            SELECT
                w."userId"::text AS user_id,
                w."courseId"::text AS course_id
            FROM "Wishlist" w
            WHERE w."courseId" = ANY(%s::uuid[])
            """,
            (published_course_ids,),
        )
        for row in cur.fetchall():
            key = (row["user_id"], row["course_id"])
            scores[key] += 2.0

        cur.execute(
            """
            SELECT
                i."userId"::text AS user_id,
                i."courseId"::text AS course_id,
                i."eventType"::text AS event_type,
                COUNT(*)::int AS event_count
            FROM "Interaction" i
            WHERE i."userId" IS NOT NULL
              AND i."courseId" = ANY(%s::uuid[])
              AND i."eventType" IN (
                'COURSE_VIEW',
                'ENROLL',
                'LESSON_COMPLETE',
                'QUIZ_SUBMIT',
                'COURSE_COMPLETE',
                'WISHLIST_ADD',
                'RECOMMENDATION_CLICK'
              )
            GROUP BY i."userId", i."courseId", i."eventType"
            """,
            (published_course_ids,),
        )
        for row in cur.fetchall():
            key = (row["user_id"], row["course_id"])
            base = _INTERACTION_EVENT_WEIGHTS.get(row["event_type"], 0.0)
            # Cap repeated events (e.g. multiple views) deterministically
            capped = min(int(row["event_count"]), 3)
            scores[key] += base * (1.0 + 0.25 * (capped - 1))

        return tuple(
            InteractionAffinityRow(user_id=uid, course_id=cid, weight=round(weight, 6))
            for (uid, cid), weight in sorted(scores.items())
            if abs(weight) > 1e-6
        )

    def fetch_user_context(self, user_id: str) -> UserContext:
        with self._pool.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                SELECT id::text AS id, "isActive" AS is_active
                FROM "User"
                WHERE id = %s::uuid
                LIMIT 1
                """,
                (user_id,),
            )
            user_row = cur.fetchone()
            if not user_row or not bool(user_row["is_active"]):
                return UserContext(user_id=user_id, exists=False)

            cur.execute(
                """
                SELECT
                    s.slug AS skill_slug,
                    s.name AS skill_name,
                    us."proficiencyLevel"::text AS proficiency_level,
                    us.source::text AS source
                FROM "UserSkill" us
                JOIN "Skill" s ON s.id = us."skillId"
                WHERE us."userId" = %s::uuid
                ORDER BY s.slug ASC
                """,
                (user_id,),
            )
            user_skills = tuple(
                UserSkillRecord(
                    skill_slug=row["skill_slug"],
                    skill_name=row["skill_name"],
                    proficiency_level=row["proficiency_level"],
                    source=row["source"],
                )
                for row in cur.fetchall()
            )

            cur.execute(
                """
                SELECT "courseId"::text AS course_id, status::text AS status
                FROM "Enrollment"
                WHERE "userId" = %s::uuid
                ORDER BY "startedAt" ASC
                """,
                (user_id,),
            )
            active_ids: set[str] = set()
            completed_ids: set[str] = set()
            dropped_only_ids: set[str] = set()
            for row in cur.fetchall():
                cid = row["course_id"]
                status = row["status"]
                if status == "COMPLETED":
                    completed_ids.add(cid)
                    active_ids.discard(cid)
                    dropped_only_ids.discard(cid)
                elif status == "ACTIVE" and cid not in completed_ids:
                    active_ids.add(cid)
                    dropped_only_ids.discard(cid)
                elif status == "DROPPED" and cid not in completed_ids and cid not in active_ids:
                    dropped_only_ids.add(cid)

            cur.execute(
                """
                SELECT "courseId"::text AS course_id, stars
                FROM "Rating"
                WHERE "userId" = %s::uuid
                """,
                (user_id,),
            )
            ratings_by_course = {row["course_id"]: int(row["stars"]) for row in cur.fetchall()}

            cur.execute(
                """
                SELECT "courseId"::text AS course_id
                FROM "Wishlist"
                WHERE "userId" = %s::uuid
                """,
                (user_id,),
            )
            wishlisted_ids = frozenset(row["course_id"] for row in cur.fetchall())

            cur.execute(
                """
                SELECT
                    "courseId"::text AS course_id,
                    "eventType"::text AS event_type,
                    COUNT(*)::int AS event_count
                FROM "Interaction"
                WHERE "userId" = %s::uuid
                  AND "courseId" IS NOT NULL
                  AND "eventType" IN (
                    'COURSE_VIEW',
                    'ENROLL',
                    'LESSON_COMPLETE',
                    'QUIZ_SUBMIT',
                    'COURSE_COMPLETE',
                    'WISHLIST_ADD',
                    'RECOMMENDATION_CLICK'
                  )
                GROUP BY "courseId", "eventType"
                """,
                (user_id,),
            )
            interaction_weights: dict[str, float] = defaultdict(float)
            for row in cur.fetchall():
                cid = row["course_id"]
                base = _INTERACTION_EVENT_WEIGHTS.get(row["event_type"], 0.0)
                capped = min(int(row["event_count"]), 3)
                interaction_weights[cid] += base * (1.0 + 0.25 * (capped - 1))

        return UserContext(
            user_id=user_id,
            exists=True,
            user_skills=user_skills,
            active_course_ids=frozenset(active_ids),
            completed_course_ids=frozenset(completed_ids),
            dropped_course_ids=frozenset(dropped_only_ids),
            wishlisted_course_ids=wishlisted_ids,
            ratings_by_course=ratings_by_course,
            positive_interaction_weights=dict(interaction_weights),
        )
