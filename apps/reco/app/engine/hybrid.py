from __future__ import annotations

from collections.abc import Sequence
from typing import Literal

from app.engine.collaborative import compute_collaborative_scores
from app.engine.content import compute_user_content_scores
from app.engine.popularity import compute_popularity_scores
from app.engine.types import (
    CatalogSnapshot,
    CourseRecord,
    RecommendationResultItem,
    UserContext,
)


def is_course_eligible_for_user(
    course: CourseRecord,
    user_context: UserContext,
    exclude_enrolled: bool = True,
    exclude_dropped: bool = True,
) -> bool:
    """
    Enforces course recommendation eligibility for personalized discovery:
    - Always excludes COMPLETED courses (already finished).
    - Excludes ACTIVE enrollments when exclude_enrolled=True.
    - Excludes DROPPED enrollments when exclude_dropped=True (unless re-enrolled ACTIVE).
    - Never excludes courses merely because they were viewed, wishlisted, or rated.
    """
    if course.id in user_context.completed_course_ids:
        return False
    if exclude_enrolled and course.id in user_context.active_course_ids:
        return False
    return not (exclude_dropped and course.id in user_context.dropped_course_ids)


def recommend_trending_courses(
    snapshot: CatalogSnapshot,
    limit: int = 10,
) -> list[RecommendationResultItem]:
    """Returns deterministic trending/popular courses across all published courses."""
    if not snapshot.courses:
        return []

    popularity_scores = compute_popularity_scores(
        snapshot.courses, reference_time=snapshot.generated_at
    )
    results: list[RecommendationResultItem] = []
    for course in snapshot.courses:
        score = popularity_scores.get(course.id, 0.0)
        if course.ratings_count > 0:
            reason = (
                f"Trending in {course.category} "
                f"({course.average_rating:.1f}★ from {course.ratings_count} ratings)"
            )
        elif course.enrollments_count > 0:
            reason = f"Popular in {course.category} with {course.enrollments_count} enrollments"
        else:
            reason = f"Featured published course in {course.category}"

        results.append(
            RecommendationResultItem(
                course=course,
                score=round(score, 4),
                reason=reason,
                matched_skills=(),
            )
        )

    results.sort(
        key=lambda item: (
            -item.score,
            -item.course.average_rating,
            -item.course.enrollments_count,
            item.course.id,
        )
    )
    return results[:limit]


def recommend_for_user(
    snapshot: CatalogSnapshot,
    user_context: UserContext,
    weights: tuple[float, float, float],
    limit: int = 10,
    exclude_enrolled: bool = True,
    exclude_dropped: bool = True,
) -> tuple[Literal["HYBRID", "COLD_START"], list[RecommendationResultItem]]:
    """
    Computes hybrid personalized recommendations or deterministic COLD_START fallbacks.

    Returns `(strategy, items)` where `strategy` is `"HYBRID"` or `"COLD_START"`.
    """
    strategy: Literal["HYBRID", "COLD_START"]
    if not snapshot.courses:
        strategy = "COLD_START" if not user_context.has_history_or_skills else "HYBRID"
        return strategy, []

    eligible_courses: Sequence[CourseRecord] = [
        c
        for c in snapshot.courses
        if is_course_eligible_for_user(
            c,
            user_context=user_context,
            exclude_enrolled=exclude_enrolled,
            exclude_dropped=exclude_dropped,
        )
    ]
    if not eligible_courses:
        strategy = "COLD_START" if not user_context.has_history_or_skills else "HYBRID"
        return strategy, []

    popularity_scores = compute_popularity_scores(
        snapshot.courses, reference_time=snapshot.generated_at
    )

    if not user_context.has_history_or_skills:
        cold_items = [
            RecommendationResultItem(
                course=course,
                score=round(popularity_scores.get(course.id, 0.0), 4),
                reason=(
                    f"Popular starter course in {course.category}"
                    if course.level == "BEGINNER"
                    else f"Top-rated course in {course.category}"
                ),
                matched_skills=(),
            )
            for course in eligible_courses
        ]
        cold_items.sort(
            key=lambda item: (
                -item.score,
                -item.course.average_rating,
                -item.course.enrollments_count,
                item.course.id,
            )
        )
        return "COLD_START", cold_items[:limit]

    content_scores, matched_skills_map = compute_user_content_scores(snapshot.courses, user_context)
    collab_scores, has_collab_support = compute_collaborative_scores(
        snapshot.courses, snapshot.affinities, user_context.user_id
    )

    w_content, w_collab, w_pop = weights
    if not has_collab_support:
        denom = w_content + w_pop
        w_content_eff = (w_content / denom) if denom > 0 else 0.7
        w_collab_eff = 0.0
        w_pop_eff = (w_pop / denom) if denom > 0 else 0.3
    else:
        denom = w_content + w_collab + w_pop
        w_content_eff = w_content / denom
        w_collab_eff = w_collab / denom
        w_pop_eff = w_pop / denom

    items: list[RecommendationResultItem] = []
    for course in eligible_courses:
        c_score = content_scores.get(course.id, 0.0)
        cf_score = collab_scores.get(course.id, 0.0)
        p_score = popularity_scores.get(course.id, 0.0)
        matched_skills = matched_skills_map.get(course.id, ())

        # Small wishlist/positive-rating reinforcement if still eligible
        bonus = 0.06 if course.id in user_context.wishlisted_course_ids else 0.0
        if user_context.ratings_by_course.get(course.id, 0) >= 4:
            bonus += 0.04

        final_score = min(
            1.0,
            w_content_eff * c_score + w_collab_eff * cf_score + w_pop_eff * p_score + bonus,
        )

        # Deterministic explanation driven by strongest contributing signal
        contrib_content = w_content_eff * c_score
        contrib_collab = w_collab_eff * cf_score
        contrib_pop = w_pop_eff * p_score

        if course.id in user_context.wishlisted_course_ids:
            reason = (
                f"Saved in your wishlist and matches your learning profile in {course.category}"
            )
        elif (
            contrib_collab >= contrib_content and contrib_collab >= contrib_pop and cf_score > 0.05
        ):
            reason = f"Popular among learners with similar enrollments in {course.category}"
        elif matched_skills:
            reason = f"Matches your interest in {', '.join(matched_skills[:3])}"
        elif contrib_content >= contrib_pop and c_score > 0.05:
            reason = f"Aligns with your coursework in {course.category}"
        else:
            reason = f"Top-rated course in {course.category}"

        items.append(
            RecommendationResultItem(
                course=course,
                score=round(final_score, 4),
                reason=reason,
                matched_skills=matched_skills,
            )
        )

    items.sort(
        key=lambda item: (
            -item.score,
            -item.course.average_rating,
            -item.course.enrollments_count,
            item.course.id,
        )
    )
    return "HYBRID", items[:limit]
