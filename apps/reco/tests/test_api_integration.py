from __future__ import annotations

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.engine.types import CatalogSnapshot, UserContext
from app.main import create_app
from tests.conftest import InMemoryCache, InMemoryRecoRepository


def _build_client(
    test_settings: Settings,
    sample_snapshot: CatalogSnapshot,
    sample_users: dict[str, UserContext],
    *,
    db_healthy: bool = True,
    redis_status: str = "up",
    redis_fail_ops: bool = False,
) -> tuple[TestClient, InMemoryRecoRepository, InMemoryCache]:
    repo = InMemoryRecoRepository(sample_snapshot, sample_users, healthy=db_healthy)
    cache = InMemoryCache(status=redis_status, fail_ops=redis_fail_ops)
    app = create_app(settings_override=test_settings, repo_override=repo, cache_override=cache)  # type: ignore[arg-type]
    return TestClient(app), repo, cache


def test_internal_api_key_authentication_required(
    test_settings: Settings,
    sample_snapshot: CatalogSnapshot,
    sample_users: dict[str, UserContext],
) -> None:
    with _build_client(test_settings, sample_snapshot, sample_users)[0] as client:
        res_missing = client.get("/recommend/trending")
        assert res_missing.status_code == 401
        body = res_missing.json()
        assert body["code"] == "INVALID_INTERNAL_API_KEY"
        assert "test_internal_api_key" not in str(body)

        res_wrong = client.get("/recommend/trending", headers={"X-Internal-API-Key": "wrong-key"})
        assert res_wrong.status_code == 401

        res_ok = client.get(
            "/internal/v1/recommend/trending",
            headers={"X-Internal-API-Key": test_settings.RECO_INTERNAL_API_KEY},
        )
        assert res_ok.status_code == 200
        assert res_ok.json()["strategy"] == "TRENDING"


def test_health_and_readiness_endpoints_with_optional_redis_degradation(
    test_settings: Settings,
    sample_snapshot: CatalogSnapshot,
    sample_users: dict[str, UserContext],
) -> None:
    with _build_client(test_settings, sample_snapshot, sample_users, redis_status="down")[
        0
    ] as client:
        h = client.get("/health")
        assert h.status_code == 200
        assert h.json()["status"] == "ok"
        assert "password" not in h.text.lower()

        r = client.get("/ready")
        assert r.status_code == 200
        assert r.json()["status"] == "degraded"
        assert r.json()["database"] == "up"
        assert r.json()["redis"] == "down"

    with _build_client(test_settings, sample_snapshot, sample_users, db_healthy=False)[0] as client:
        r_down = client.get("/ready")
        assert r_down.status_code == 503
        assert r_down.json()["status"] == "unavailable"
        assert r_down.json()["database"] == "down"


def test_user_recommendations_eligibility_cache_and_graceful_redis_failure(
    test_settings: Settings,
    sample_snapshot: CatalogSnapshot,
    sample_users: dict[str, UserContext],
) -> None:
    headers = {"X-Internal-API-Key": test_settings.RECO_INTERNAL_API_KEY}
    user_id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"

    with _build_client(test_settings, sample_snapshot, sample_users)[0] as client:
        res1 = client.get(f"/recommend/user?user_id={user_id}&limit=5", headers=headers)
        assert res1.status_code == 200
        data1 = res1.json()
        assert data1["strategy"] == "HYBRID"
        assert data1["cached"] is False
        returned_ids = {item["courseId"] for item in data1["items"]}
        # c1 (completed), c2 (active), c4 (dropped) are excluded
        assert sample_snapshot.courses[0].id not in returned_ids
        assert sample_snapshot.courses[1].id not in returned_ids
        assert sample_snapshot.courses[3].id not in returned_ids
        assert sample_snapshot.courses[2].id in returned_ids

        # Second call hits cache
        res2 = client.get(f"/internal/v1/recommend/user?user_id={user_id}&limit=5", headers=headers)
        assert res2.status_code == 200
        assert res2.json()["cached"] is True

        # Cache refresh clears keys
        refresh = client.post("/internal/v1/cache/refresh", headers=headers)
        assert refresh.status_code == 200
        assert refresh.json()["clearedKeys"] >= 1

        res3 = client.get(f"/recommend/user?user_id={user_id}&limit=5", headers=headers)
        assert res3.status_code == 200
        assert res3.json()["cached"] is False

    # Graceful fallback if Redis read/write errors happen
    with _build_client(
        test_settings, sample_snapshot, sample_users, redis_status="down", redis_fail_ops=True
    )[0] as client:
        res_no_redis = client.get(f"/recommend/user?user_id={user_id}&limit=5", headers=headers)
        assert res_no_redis.status_code == 200
        assert res_no_redis.json()["cached"] is False
        assert len(res_no_redis.json()["items"]) >= 1


def test_similar_courses_cold_start_and_validation_errors(
    test_settings: Settings,
    sample_snapshot: CatalogSnapshot,
    sample_users: dict[str, UserContext],
) -> None:
    headers = {"X-Internal-API-Key": test_settings.RECO_INTERNAL_API_KEY}
    c1_id = sample_snapshot.courses[0].id

    with _build_client(test_settings, sample_snapshot, sample_users)[0] as client:
        sim = client.get(f"/recommend/similar?course_id={c1_id}&limit=3", headers=headers)
        assert sim.status_code == 200
        sim_body = sim.json()
        assert sim_body["strategy"] == "CONTENT_SIMILARITY"
        assert len(sim_body["items"]) == 3
        assert all(i["courseId"] != c1_id for i in sim_body["items"])

        # Unknown / unpublished course_id -> 404
        missing_course = client.get(
            "/recommend/similar?course_id=99999999-9999-9999-9999-999999999999",
            headers=headers,
        )
        assert missing_course.status_code == 404
        assert missing_course.json()["code"] == "COURSE_NOT_FOUND"

        # Unknown user -> COLD_START 200
        unknown_user = client.get(
            "/recommend/user?user_id=99999999-9999-9999-9999-999999999999&limit=4",
            headers=headers,
        )
        assert unknown_user.status_code == 200
        assert unknown_user.json()["strategy"] == "COLD_START"
        assert len(unknown_user.json()["items"]) == 4

        # Invalid limit or UUID -> 422 canonical envelope
        bad_limit = client.get(
            "/recommend/user?user_id=99999999-9999-9999-9999-999999999999&limit=500",
            headers=headers,
        )
        assert bad_limit.status_code == 422
        assert bad_limit.json()["code"] == "VALIDATION_ERROR"

        bad_uuid = client.get("/recommend/similar?course_id=not-a-uuid", headers=headers)
        assert bad_uuid.status_code == 422


def test_skillgap_endpoint_contract_and_cache_publication_guard(
    test_settings: Settings,
    sample_snapshot: CatalogSnapshot,
    sample_users: dict[str, UserContext],
) -> None:
    headers = {"X-Internal-API-Key": test_settings.RECO_INTERNAL_API_KEY}

    client, repo, _cache = _build_client(test_settings, sample_snapshot, sample_users)
    with client:
        bad_req = client.post("/recommend/skillgap", json={"targetSkills": []}, headers=headers)
        assert bad_req.status_code == 422

        res = client.post(
            "/recommend/skillgap",
            json={
                "targetSkills": ["Python", "FastAPI", "Docker"],
                "currentSkills": ["Python"],
                "limit": 4,
            },
            headers=headers,
        )
        assert res.status_code == 200
        body = res.json()
        assert body["strategy"] == "SKILL_GAP"
        assert body["missingSkills"] == ["FastAPI", "Docker"]
        assert body["coveragePercent"] == 33.3
        assert body["items"][0]["courseId"] == sample_snapshot.courses[1].id

        # Cached hit while published
        res_cached = client.post(
            "/recommend/skillgap",
            json={
                "targetSkills": ["Python", "FastAPI", "Docker"],
                "currentSkills": ["Python"],
                "limit": 4,
            },
            headers=headers,
        )
        assert res_cached.status_code == 200
        assert res_cached.json()["cached"] is True

        # Simulate top course getting unpublished (archived/draft) without explicit cache wipe:
        # cache guard must detect unpublished courseId and recompute safely!
        remaining = tuple(
            c for c in sample_snapshot.courses if c.id != sample_snapshot.courses[1].id
        )
        repo.snapshot = CatalogSnapshot(
            courses=remaining,
            affinities=sample_snapshot.affinities,
            generated_at=sample_snapshot.generated_at,
        )
        res_after_unpublish = client.post(
            "/recommend/skillgap",
            json={
                "targetSkills": ["Python", "FastAPI", "Docker"],
                "currentSkills": ["Python"],
                "limit": 4,
            },
            headers=headers,
        )
        assert res_after_unpublish.status_code == 200
        assert res_after_unpublish.json()["cached"] is False
        assert all(
            item["courseId"] != sample_snapshot.courses[1].id
            for item in res_after_unpublish.json()["items"]
        )
