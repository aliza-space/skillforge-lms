from __future__ import annotations

import os

import psycopg
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app

pytestmark = pytest.mark.skipif(
    os.getenv("RUN_LIVE_INTEGRATION") != "1",
    reason="Runs inside Docker network when RUN_LIVE_INTEGRATION=1",
)


def _live_settings() -> Settings:
    return Settings(
        APP_ENV="development",
        RECO_INTERNAL_API_KEY=os.environ["RECO_INTERNAL_API_KEY"],
        RECO_READONLY_DATABASE_URL=os.environ["RECO_READONLY_DATABASE_URL"],
        REDIS_URL=os.environ.get("REDIS_URL"),
        RECO_CACHE_TTL_SECONDS=int(os.environ.get("RECO_CACHE_TTL_SECONDS", "300")),
    )


def test_readonly_role_blocks_pii_and_writes() -> None:
    db_url = os.environ["RECO_READONLY_DATABASE_URL"]
    with psycopg.connect(db_url) as conn, conn.cursor() as cur:
        cur.execute("SELECT count(*) FROM \"Course\" WHERE status = 'PUBLISHED'")
        assert cur.fetchone()[0] >= 9  # type: ignore[index]

        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            cur.execute('SELECT email FROM "User" LIMIT 1')
        conn.rollback()

        with pytest.raises(psycopg.errors.ReadOnlySqlTransaction):
            cur.execute('DELETE FROM "Course" WHERE false')
        conn.rollback()


def test_live_endpoints_against_seeded_postgres_and_redis() -> None:
    settings = _live_settings()
    headers = {"X-Internal-API-Key": settings.RECO_INTERNAL_API_KEY}

    # Lookup real seeded IDs via read-only connection (course slugs & enrollments, no User PII)
    with psycopg.connect(settings.RECO_READONLY_DATABASE_URL) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT id::text, slug, status::text
            FROM "Course"
            WHERE slug IN (
                'python-for-data-and-backend-services',
                'machine-learning-system-design-capstone'
            )
            """
        )
        courses_map = {row[1]: (row[0], row[2]) for row in cur.fetchall()}

        cur.execute(
            """
            SELECT "userId"::text, array_agg("courseId"::text)
            FROM "Enrollment"
            WHERE status IN ('ACTIVE', 'COMPLETED')
            GROUP BY "userId"
            ORDER BY count(*) DESC
            LIMIT 1
            """
        )
        user_row = cur.fetchone()
        assert user_row is not None
        active_user_id = user_row[0]
        user_excluded_ids = set(user_row[1])

    published_py_id = courses_map["python-for-data-and-backend-services"][0]
    draft_id = courses_map["machine-learning-system-design-capstone"][0]

    with TestClient(create_app(settings_override=settings)) as client:
        assert client.get("/ready").status_code == 200

        # Clear cache cleanly before verifying fresh compute -> cached hit
        assert client.post("/internal/v1/cache/refresh", headers=headers).status_code == 200

        # 1. Personalized user endpoint excludes completed/active & excludes DRAFT
        u_res = client.get(f"/recommend/user?user_id={active_user_id}&limit=10", headers=headers)
        assert u_res.status_code == 200
        u_body = u_res.json()
        assert u_body["strategy"] == "HYBRID"
        assert u_body["cached"] is False
        rec_ids = {item["courseId"] for item in u_body["items"]}
        assert draft_id not in rec_ids
        assert rec_ids.isdisjoint(user_excluded_ids)

        # Second call returns cached hit
        u_cached = client.get(f"/recommend/user?user_id={active_user_id}&limit=10", headers=headers)
        assert u_cached.status_code == 200
        assert u_cached.json()["cached"] is True

        # 2. Cold-start unknown user
        cold = client.get(
            "/recommend/user?user_id=99999999-9999-9999-9999-999999999999&limit=5",
            headers=headers,
        )
        assert cold.status_code == 200
        assert cold.json()["strategy"] == "COLD_START"
        assert draft_id not in {item["courseId"] for item in cold.json()["items"]}

        # 3. Similar courses: published succeeds, draft -> 404
        sim = client.get(f"/recommend/similar?course_id={published_py_id}&limit=5", headers=headers)
        assert sim.status_code == 200
        sim_ids = {item["courseId"] for item in sim.json()["items"]}
        assert published_py_id not in sim_ids
        assert draft_id not in sim_ids

        draft_sim = client.get(f"/recommend/similar?course_id={draft_id}&limit=5", headers=headers)
        assert draft_sim.status_code == 404

        # 4. Skill-gap
        sg = client.post(
            "/recommend/skillgap",
            json={
                "targetSkills": ["Python", "FastAPI", "Machine Learning", "Docker"],
                "currentSkills": ["Python"],
                "limit": 5,
            },
            headers=headers,
        )
        assert sg.status_code == 200
        sg_body = sg.json()
        assert sg_body["missingSkills"] == ["FastAPI", "Machine Learning", "Docker"]
        assert sg_body["coveragePercent"] == 25.0
        assert draft_id not in {item["courseId"] for item in sg_body["items"]}
