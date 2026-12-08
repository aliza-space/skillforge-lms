from __future__ import annotations

import math
from collections.abc import Sequence
from datetime import UTC, datetime

import numpy as np
import numpy.typing as npt

from app.engine.types import CourseRecord


def _min_max_normalize(values: npt.NDArray[np.float64]) -> npt.NDArray[np.float64]:
    if len(values) == 0:
        return values
    vmin = float(np.min(values))
    vmax = float(np.max(values))
    if math.isclose(vmax, vmin, rel_tol=1e-9, abs_tol=1e-9):
        # Uniform modest non-zero prior when all published items have identical metrics
        return np.full_like(values, 0.5, dtype=np.float64)
    return (values - vmin) / (vmax - vmin)


def compute_popularity_scores(
    courses: Sequence[CourseRecord],
    reference_time: datetime | None = None,
) -> dict[str, float]:
    """
    Computes deterministic popularity & freshness priors in [0.0, 1.0] across published courses.

    Combines:
    - Bayesian-smoothed rating (m = 3 prior votes anchored at global mean rating)
    - Log-scaled enrollment volume log1p(enrollmentsCount)
    - Recent 30-day interaction velocity log1p(recentInteractionsCount)
    - Published recency decay (soft prior so new courses without behavioral history are not starved)
    """
    if not courses:
        return {}

    now = reference_time or datetime.now(UTC)
    if now.tzinfo is None:
        now = now.replace(tzinfo=UTC)

    rated_means = [c.average_rating for c in courses if c.ratings_count > 0]
    prior_mean = float(np.mean(rated_means)) if rated_means else 3.5
    prior_weight = 3.0

    bayesian_raw = np.array(
        [
            (c.ratings_count * c.average_rating + prior_weight * prior_mean)
            / (c.ratings_count + prior_weight)
            for c in courses
        ],
        dtype=np.float64,
    )
    enroll_raw = np.array(
        [math.log1p(max(0, c.enrollments_count)) for c in courses], dtype=np.float64
    )
    velocity_raw = np.array(
        [math.log1p(max(0, c.recent_interactions_count + c.views_count * 0.2)) for c in courses],
        dtype=np.float64,
    )

    freshness_values: list[float] = []
    for c in courses:
        anchor = c.published_at or c.created_at
        if anchor.tzinfo is None:
            anchor = anchor.replace(tzinfo=UTC)
        age_days = max(0.0, (now - anchor).total_seconds() / 86400.0)
        freshness_values.append(math.exp(-age_days / 90.0))
    freshness_raw = np.array(freshness_values, dtype=np.float64)

    rating_norm = np.clip(bayesian_raw / 5.0, 0.0, 1.0)
    enroll_norm = _min_max_normalize(enroll_raw)
    velocity_norm = _min_max_normalize(velocity_raw)
    freshness_norm = _min_max_normalize(freshness_raw)

    combined = (
        0.40 * rating_norm + 0.30 * enroll_norm + 0.20 * velocity_norm + 0.10 * freshness_norm
    )
    normalized = np.clip(_min_max_normalize(combined), 0.0, 1.0)
    return {
        course.id: float(round(float(score), 6))
        for course, score in zip(courses, normalized, strict=True)
    }
