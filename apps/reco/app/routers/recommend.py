from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request

from app.cache.redis_cache import RedisCacheService
from app.core.errors import AppError
from app.core.security import verify_internal_api_key
from app.db.repository import RecoDataRepository
from app.engine.content import recommend_similar_courses
from app.engine.hybrid import recommend_for_user, recommend_trending_courses
from app.engine.skill_gap import analyze_skill_gap
from app.engine.types import RecommendationResultItem
from app.schemas.recommend import (
    CacheRefreshResponse,
    RecommendationListResponse,
    RecommendedCourseItem,
    SkillGapCourseItem,
    SkillGapRequest,
    SkillGapResponse,
)

logger = logging.getLogger(__name__)

router = APIRouter(
    tags=["Recommendations"],
    dependencies=[Depends(verify_internal_api_key)],
)


def _to_recommended_item(item: RecommendationResultItem) -> RecommendedCourseItem:
    return RecommendedCourseItem(
        courseId=item.course.id,
        title=item.course.title,
        slug=item.course.slug,
        category=item.course.category,
        level=item.course.level,
        averageRating=round(float(item.course.average_rating), 2),
        ratingsCount=item.course.ratings_count,
        enrollmentsCount=item.course.enrollments_count,
        score=item.score,
        reason=item.reason,
        matchedSkills=list(item.matched_skills),
    )


def _validate_cached_items(
    cached_payload: dict[str, Any] | None,
    published_ids: frozenset[str],
    forbidden_ids: frozenset[str] = frozenset(),
) -> dict[str, Any] | None:
    if not cached_payload:
        return None
    items = cached_payload.get("items")
    if not isinstance(items, list):
        return None
    for entry in items:
        cid = entry.get("courseId") if isinstance(entry, dict) else None
        if not cid or cid not in published_ids or cid in forbidden_ids:
            # Invalidate stale entry when any course becomes unpublished or newly ineligible
            return None
    cached_payload["cached"] = True
    return cached_payload


@router.get("/recommend/user", response_model=RecommendationListResponse)
@router.get(
    "/internal/v1/recommend/user",
    response_model=RecommendationListResponse,
    include_in_schema=False,
)
def get_user_recommendations(
    request: Request,
    user_id: Annotated[UUID, Query(description="Target user UUID")],
    limit: Annotated[int, Query(ge=1, le=50)] = 10,
    exclude_enrolled: Annotated[bool, Query()] = True,
) -> RecommendationListResponse:
    """Computes personalized hybrid or cold-start recommendations for a user."""
    settings = request.app.state.settings
    repo: RecoDataRepository = request.app.state.repo
    cache: RedisCacheService = request.app.state.cache

    bounded_limit = min(limit, settings.RECO_MAX_LIMIT)
    user_id_str = str(user_id)
    cache_key = cache.build_key(
        "user",
        {
            "user_id": user_id_str,
            "limit": bounded_limit,
            "exclude_enrolled": exclude_enrolled,
        },
    )

    user_context = repo.fetch_user_context(user_id_str)
    forbidden_ids = set(user_context.completed_course_ids) | set(user_context.dropped_course_ids)
    if exclude_enrolled:
        forbidden_ids |= set(user_context.active_course_ids)

    cached_raw = cache.get_json(cache_key)
    if cached_raw is not None:
        published_ids = repo.fetch_published_course_ids()
        validated = _validate_cached_items(cached_raw, published_ids, frozenset(forbidden_ids))
        if validated is not None:
            return RecommendationListResponse.model_validate(validated)

    snapshot = repo.fetch_catalog_snapshot()
    strategy, items = recommend_for_user(
        snapshot=snapshot,
        user_context=user_context,
        weights=settings.normalized_hybrid_weights,
        limit=bounded_limit,
        exclude_enrolled=exclude_enrolled,
        exclude_dropped=True,
    )

    response = RecommendationListResponse(
        strategy=strategy,
        cached=False,
        generatedAt=snapshot.generated_at,
        items=[_to_recommended_item(i) for i in items],
    )
    cache.set_json(cache_key, response.model_dump(mode="json"))
    logger.info(
        "Generated user recommendations",
        extra={"strategy": strategy, "count": len(response.items), "cached": False},
    )
    return response


@router.get("/recommend/similar", response_model=RecommendationListResponse)
@router.get(
    "/internal/v1/recommend/similar",
    response_model=RecommendationListResponse,
    include_in_schema=False,
)
def get_similar_recommendations(
    request: Request,
    course_id: Annotated[UUID, Query(description="Reference published course UUID")],
    limit: Annotated[int, Query(ge=1, le=50)] = 6,
) -> RecommendationListResponse:
    """Computes TF-IDF + skill overlap similar courses for a published course."""
    settings = request.app.state.settings
    repo: RecoDataRepository = request.app.state.repo
    cache: RedisCacheService = request.app.state.cache

    course_id_str = str(course_id)
    if not repo.is_course_published(course_id_str):
        raise AppError(
            status_code=404,
            code="COURSE_NOT_FOUND",
            message="Published course not found for similarity lookup",
        )

    bounded_limit = min(limit, settings.RECO_MAX_LIMIT)
    cache_key = cache.build_key(
        "similar",
        {"course_id": course_id_str, "limit": bounded_limit},
    )
    cached_raw = cache.get_json(cache_key)
    if cached_raw is not None:
        published_ids = repo.fetch_published_course_ids()
        validated = _validate_cached_items(cached_raw, published_ids, frozenset({course_id_str}))
        if validated is not None:
            return RecommendationListResponse.model_validate(validated)

    snapshot = repo.fetch_catalog_snapshot()
    items = recommend_similar_courses(
        courses=snapshot.courses,
        target_course_id=course_id_str,
        limit=bounded_limit,
    )
    response = RecommendationListResponse(
        strategy="CONTENT_SIMILARITY",
        cached=False,
        generatedAt=snapshot.generated_at,
        items=[_to_recommended_item(i) for i in items],
    )
    cache.set_json(cache_key, response.model_dump(mode="json"))
    logger.info(
        "Generated similar course recommendations",
        extra={"strategy": "CONTENT_SIMILARITY", "count": len(response.items), "cached": False},
    )
    return response


@router.get("/recommend/trending", response_model=RecommendationListResponse)
@router.get(
    "/internal/v1/recommend/trending",
    response_model=RecommendationListResponse,
    include_in_schema=False,
)
def get_trending_recommendations(
    request: Request,
    limit: Annotated[int, Query(ge=1, le=50)] = 10,
) -> RecommendationListResponse:
    """Returns deterministic popularity and trending recommendations across published courses."""
    settings = request.app.state.settings
    repo: RecoDataRepository = request.app.state.repo
    cache: RedisCacheService = request.app.state.cache

    bounded_limit = min(limit, settings.RECO_MAX_LIMIT)
    cache_key = cache.build_key("trending", {"limit": bounded_limit})
    cached_raw = cache.get_json(cache_key)
    if cached_raw is not None:
        published_ids = repo.fetch_published_course_ids()
        validated = _validate_cached_items(cached_raw, published_ids)
        if validated is not None:
            return RecommendationListResponse.model_validate(validated)

    snapshot = repo.fetch_catalog_snapshot()
    items = recommend_trending_courses(snapshot=snapshot, limit=bounded_limit)
    response = RecommendationListResponse(
        strategy="TRENDING",
        cached=False,
        generatedAt=snapshot.generated_at,
        items=[_to_recommended_item(i) for i in items],
    )
    cache.set_json(cache_key, response.model_dump(mode="json"))
    return response


@router.post("/recommend/skillgap", response_model=SkillGapResponse)
@router.post(
    "/internal/v1/recommend/skillgap",
    response_model=SkillGapResponse,
    include_in_schema=False,
)
def post_skill_gap_recommendations(
    request: Request,
    payload: SkillGapRequest,
) -> SkillGapResponse:
    """Analyzes target vs. current skills and ranks published courses closing missing gaps."""
    settings = request.app.state.settings
    repo: RecoDataRepository = request.app.state.repo
    cache: RedisCacheService = request.app.state.cache

    bounded_limit = min(payload.limit, settings.RECO_MAX_LIMIT)
    user_id_str = str(payload.userId) if payload.userId else None
    user_context = repo.fetch_user_context(user_id_str) if user_id_str else None
    completed_ids = user_context.completed_course_ids if user_context else frozenset()

    cache_key = cache.build_key(
        "skillgap",
        {
            "targetSkills": sorted({s.strip().lower() for s in payload.targetSkills if s.strip()}),
            "currentSkills": sorted(
                {s.strip().lower() for s in payload.currentSkills if s.strip()}
            ),
            "targetRole": payload.targetRole.strip().lower() if payload.targetRole else None,
            "userId": user_id_str,
            "limit": bounded_limit,
        },
    )
    cached_raw = cache.get_json(cache_key)
    if cached_raw is not None:
        published_ids = repo.fetch_published_course_ids()
        validated = _validate_cached_items(cached_raw, published_ids, completed_ids)
        if validated is not None:
            return SkillGapResponse.model_validate(validated)

    snapshot = repo.fetch_catalog_snapshot()
    result = analyze_skill_gap(
        snapshot=snapshot,
        target_skills=payload.targetSkills,
        current_skills=payload.currentSkills,
        target_role=payload.targetRole,
        user_context=user_context,
        limit=bounded_limit,
    )

    items = [
        SkillGapCourseItem(
            courseId=match.course.id,
            title=match.course.title,
            slug=match.course.slug,
            category=match.course.category,
            level=match.course.level,
            averageRating=round(float(match.course.average_rating), 2),
            score=match.score,
            coveredMissingSkills=list(match.covered_missing_skills),
            reason=match.reason,
        )
        for match in result.items
    ]

    response = SkillGapResponse(
        strategy="SKILL_GAP",
        cached=False,
        generatedAt=snapshot.generated_at,
        currentSkills=list(result.current_skills),
        targetSkills=list(result.target_skills),
        missingSkills=list(result.missing_skills),
        coveragePercent=result.coverage_percent,
        items=items,
    )
    cache.set_json(cache_key, response.model_dump(mode="json"))
    logger.info(
        "Computed skill-gap recommendations",
        extra={"missingCount": len(response.missingSkills), "count": len(response.items)},
    )
    return response


@router.post("/recommend/refresh", response_model=CacheRefreshResponse)
@router.post(
    "/internal/v1/cache/refresh",
    response_model=CacheRefreshResponse,
    include_in_schema=False,
)
def refresh_recommendation_cache(request: Request) -> CacheRefreshResponse:
    """Clears cached recommendation responses in Redis (hook for BullMQ reco-refresh worker)."""
    cache: RedisCacheService = request.app.state.cache
    cleared = cache.invalidate_all()
    logger.info("Invalidated recommendation cache", extra={"clearedKeys": cleared})
    return CacheRefreshResponse(clearedKeys=cleared, refreshedAt=datetime.now(UTC))
