from __future__ import annotations

from datetime import UTC, datetime

from app.engine.collaborative import compute_collaborative_scores
from app.engine.content import compute_user_content_scores, recommend_similar_courses
from app.engine.hybrid import (
    is_course_eligible_for_user,
    recommend_for_user,
    recommend_trending_courses,
)
from app.engine.popularity import compute_popularity_scores
from app.engine.skill_gap import analyze_skill_gap
from app.engine.types import CatalogSnapshot, CourseRecord, UserContext, UserSkillRecord
from tests.conftest import make_course, make_skill


def test_popularity_scores_rank_higher_engagement_and_handle_empty_catalog() -> None:
    assert compute_popularity_scores([]) == {}

    c_low = make_course(
        "c-low",
        "Quiet Course",
        average_rating=2.5,
        ratings_count=1,
        enrollments_count=1,
        recent_interactions=0,
        days_ago=60,
    )
    c_high = make_course(
        "c-high",
        "Popular Course",
        average_rating=4.9,
        ratings_count=40,
        enrollments_count=200,
        recent_interactions=80,
        days_ago=5,
    )
    scores = compute_popularity_scores(
        [c_low, c_high], reference_time=datetime(2026, 12, 7, tzinfo=UTC)
    )
    assert scores[c_high.id] > scores[c_low.id]
    assert 0.0 <= scores[c_low.id] <= 1.0
    assert 0.0 <= scores[c_high.id] <= 1.0


def test_popularity_handles_identical_courses_deterministically() -> None:
    c1 = make_course(
        "id-b",
        "Course B",
        average_rating=0.0,
        ratings_count=0,
        enrollments_count=0,
        recent_interactions=0,
        days_ago=1,
    )
    c2 = make_course(
        "id-a",
        "Course A",
        average_rating=0.0,
        ratings_count=0,
        enrollments_count=0,
        recent_interactions=0,
        days_ago=1,
    )
    snap = CatalogSnapshot(
        courses=(c1, c2), affinities=(), generated_at=datetime(2026, 12, 7, tzinfo=UTC)
    )
    trending = recommend_trending_courses(snap, limit=10)
    # Deterministic tie-break by course_id ascending when scores & metrics are tied
    assert [item.course.id for item in trending] == ["id-a", "id-b"]


def test_similar_courses_uses_tfidf_and_skills_and_excludes_target(
    sample_snapshot: CatalogSnapshot,
) -> None:
    c1_id = sample_snapshot.courses[0].id  # Python Backend Foundations
    c2_id = sample_snapshot.courses[1].id  # FastAPI Microservices & Docker (shares Python)
    c4_id = sample_snapshot.courses[3].id  # TypeScript & NestJS (unrelated)

    similar = recommend_similar_courses(sample_snapshot.courses, c1_id, limit=4)
    returned_ids = [item.course.id for item in similar]
    assert c1_id not in returned_ids
    assert len(similar) == 4
    # Python-related courses rank ahead of unrelated TypeScript course
    assert returned_ids.index(c2_id) < returned_ids.index(c4_id)
    assert similar[0].score >= similar[-1].score


def test_similar_courses_returns_empty_for_unknown_or_single_course(
    sample_snapshot: CatalogSnapshot,
) -> None:
    assert recommend_similar_courses(sample_snapshot.courses, "non-existent", limit=5) == []
    assert (
        recommend_similar_courses(
            [sample_snapshot.courses[0]], sample_snapshot.courses[0].id, limit=5
        )
        == []
    )


def test_collaborative_scoring_detects_peer_overlap_and_handles_sparse_users(
    sample_snapshot: CatalogSnapshot,
) -> None:
    u1 = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    c3_id = sample_snapshot.courses[2].id  # Machine Learning (taken by peer u2)
    c4_id = sample_snapshot.courses[3].id  # NestJS (no co-occurrence)

    scores, has_support = compute_collaborative_scores(
        sample_snapshot.courses, sample_snapshot.affinities, u1
    )
    assert has_support is True
    assert scores[c3_id] > scores[c4_id]

    no_history_scores, no_support = compute_collaborative_scores(
        sample_snapshot.courses, sample_snapshot.affinities, "zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz"
    )
    assert no_support is False
    assert all(val == 0.0 for val in no_history_scores.values())


def test_content_user_scoring_prefers_positive_skills_and_penalizes_low_ratings(
    sample_snapshot: CatalogSnapshot,
    sample_users: dict[str, UserContext],
) -> None:
    user_ctx = sample_users["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"]
    scores, matched = compute_user_content_scores(sample_snapshot.courses, user_ctx)
    c3_id = sample_snapshot.courses[2].id  # Python / ML
    c4_id = sample_snapshot.courses[3].id  # TypeScript/NestJS (dropped & rated 1 star)
    assert scores[c3_id] > scores[c4_id]
    assert "Python" in matched[c3_id]


def test_eligibility_rules_exclude_completed_active_dropped_but_keep_viewed_or_wishlisted(
    sample_snapshot: CatalogSnapshot,
    sample_users: dict[str, UserContext],
) -> None:
    c1, c2, c3, c4, _ = sample_snapshot.courses
    user_ctx = sample_users["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"]

    assert is_course_eligible_for_user(c1, user_ctx, exclude_enrolled=True) is False  # completed
    assert (
        is_course_eligible_for_user(c1, user_ctx, exclude_enrolled=False) is False
    )  # completed stays excluded
    assert is_course_eligible_for_user(c2, user_ctx, exclude_enrolled=True) is False  # active
    assert (
        is_course_eligible_for_user(c2, user_ctx, exclude_enrolled=False) is True
    )  # active allowed when requested
    assert (
        is_course_eligible_for_user(c4, user_ctx, exclude_dropped=True) is False
    )  # dropped excluded
    assert (
        is_course_eligible_for_user(c3, user_ctx, exclude_enrolled=True) is True
    )  # wishlisted & viewed stays eligible

    viewer_ctx = sample_users["cccccccc-cccc-cccc-cccc-cccccccccccc"]
    assert is_course_eligible_for_user(c4, viewer_ctx) is True  # merely viewed is NEVER excluded


def test_hybrid_recommendation_cold_start_vs_personalized_and_determinism(
    sample_snapshot: CatalogSnapshot,
    sample_users: dict[str, UserContext],
) -> None:
    weights = (0.45, 0.35, 0.20)
    cold_user = UserContext(user_id="00000000-0000-0000-0000-000000000000", exists=False)
    strategy, cold_items = recommend_for_user(sample_snapshot, cold_user, weights=weights, limit=3)
    assert strategy == "COLD_START"
    assert len(cold_items) == 3

    # Skill-only user uses HYBRID (content + popularity) without crashing on 0 collaborative overlap
    skill_only_user = UserContext(
        user_id="dddddddd-dddd-dddd-dddd-dddddddddddd",
        exists=True,
        user_skills=(UserSkillRecord("docker", "Docker", "BEGINNER", "SELF_REPORTED"),),
    )
    strat_skill, skill_items = recommend_for_user(
        sample_snapshot, skill_only_user, weights=weights, limit=5
    )
    assert strat_skill == "HYBRID"
    assert any("Docker" in item.matched_skills for item in skill_items[:2])

    # Active user gets deterministic HYBRID output
    u1_ctx = sample_users["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"]
    strat1, run1 = recommend_for_user(sample_snapshot, u1_ctx, weights=weights, limit=5)
    strat2, run2 = recommend_for_user(sample_snapshot, u1_ctx, weights=weights, limit=5)
    assert strat1 == strat2 == "HYBRID"
    assert [i.course.id for i in run1] == [i.course.id for i in run2]
    assert [i.score for i in run1] == [i.score for i in run2]
    # c3 (Machine Learning, wishlisted + peer overlap + Python/FastAPI) ranks #1; c1/c2/c4 excluded
    assert run1[0].course.id == sample_snapshot.courses[2].id


def test_hybrid_empty_catalog_returns_empty_list() -> None:
    empty_snap = CatalogSnapshot(
        courses=(), affinities=(), generated_at=datetime(2026, 12, 7, tzinfo=UTC)
    )
    user_ctx = UserContext(user_id="u0", exists=False)
    strategy, items = recommend_for_user(empty_snap, user_ctx, (0.45, 0.35, 0.20), limit=10)
    assert strategy == "COLD_START"
    assert items == []


def test_skill_gap_computes_missing_skills_and_excludes_completed_courses(
    sample_snapshot: CatalogSnapshot,
    sample_users: dict[str, UserContext],
) -> None:
    user_ctx = sample_users["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"]
    # user_ctx has Python + completed c1 (Python), targets Python/FastAPI/Docker/ML
    result = analyze_skill_gap(
        snapshot=sample_snapshot,
        target_skills=["Python", "FastAPI", "Docker", "Machine Learning"],
        current_skills=[],
        user_context=user_ctx,
        limit=5,
    )
    assert result.missing_skills == ("FastAPI", "Docker", "Machine Learning")
    assert result.coverage_percent == 25.0
    assert len(result.items) >= 2
    # c2 covers FastAPI + Docker (2 of 3) or c3 covers Machine Learning + FastAPI (2 of 3)
    top_ids = {match.course.id for match in result.items[:2]}
    assert sample_snapshot.courses[1].id in top_ids
    assert sample_snapshot.courses[2].id in top_ids
    assert all(match.course.id != sample_snapshot.courses[0].id for match in result.items)


def test_skill_gap_full_coverage_returns_empty_items(sample_snapshot: CatalogSnapshot) -> None:
    c: CourseRecord = make_course("extra", "Extra", skills=(make_skill("python", "Python"),))
    assert c.id == "extra"
    result = analyze_skill_gap(
        snapshot=sample_snapshot,
        target_skills=["Python", "Docker"],
        current_skills=["Python", "Docker"],
        limit=5,
    )
    assert result.missing_skills == ()
    assert result.coverage_percent == 100.0
    assert result.items == ()
