from __future__ import annotations

from collections.abc import Sequence

import numpy as np
import pandas as pd
from sklearn.metrics.pairwise import cosine_similarity

from app.engine.types import CourseRecord, InteractionAffinityRow


def compute_collaborative_scores(
    courses: Sequence[CourseRecord],
    affinities: Sequence[InteractionAffinityRow],
    target_user_id: str,
) -> tuple[dict[str, float], bool]:
    """
    Computes normalized [0.0, 1.0] item-item CF scores via Pandas/NumPy/Scikit-learn.

    Returns `(scores_by_course_id, has_collaborative_support)`:
    - `has_collaborative_support` is True only when `target_user_id` has positive affinity on >= 1
      course AND at least one peer learner shares course overlap in the affinity matrix.
    - Purely deterministic over sorted course IDs and sorted user IDs.
    """
    course_ids = [c.id for c in courses]
    if not course_ids or not affinities:
        return {cid: 0.0 for cid in course_ids}, False

    df = pd.DataFrame(
        [(row.user_id, row.course_id, row.weight) for row in affinities],
        columns=["user_id", "course_id", "weight"],
    )
    df = df[df["course_id"].isin(course_ids)]
    if df.empty:
        return {cid: 0.0 for cid in course_ids}, False

    matrix_df = df.pivot_table(
        index="course_id",
        columns="user_id",
        values="weight",
        aggfunc="sum",
        fill_value=0.0,
    ).reindex(index=course_ids, fill_value=0.0)

    if target_user_id not in matrix_df.columns or matrix_df.shape[1] < 2:
        return {cid: 0.0 for cid in course_ids}, False

    user_vector = matrix_df[target_user_id].to_numpy(dtype=np.float64)
    positive_user_mask = user_vector > 0.0
    if not np.any(positive_user_mask):
        return {cid: 0.0 for cid in course_ids}, False

    # Require at least one other user sharing at least one course with target_user_id
    peer_df = matrix_df.drop(columns=[target_user_id])
    shared_courses_mask = np.any(
        peer_df.to_numpy(dtype=np.float64)[positive_user_mask] > 0.0, axis=1
    )
    if not np.any(shared_courses_mask):
        return {cid: 0.0 for cid in course_ids}, False

    # Build item-item cosine similarity across all user vectors (non-negative affinities)
    positive_matrix = np.maximum(matrix_df.to_numpy(dtype=np.float64), 0.0)
    row_norms = np.linalg.norm(positive_matrix, axis=1)
    if np.all(row_norms == 0.0):
        return {cid: 0.0 for cid in course_ids}, False

    item_sim = cosine_similarity(positive_matrix)
    np.fill_diagonal(item_sim, 0.0)
    item_sim = np.clip(item_sim, 0.0, 1.0)

    # Predicted affinity = weighted average similarity to target user's positively engaged items
    pos_weights = np.maximum(user_vector, 0.0)
    numer = item_sim @ pos_weights
    denom = float(np.sum(pos_weights))
    raw_scores = numer / denom if denom > 0 else np.zeros(len(course_ids), dtype=np.float64)

    max_raw = float(np.max(raw_scores))
    if max_raw <= 1e-9:
        return {cid: 0.0 for cid in course_ids}, False

    normalized = np.clip(raw_scores / max_raw, 0.0, 1.0)
    return (
        {cid: float(round(float(val), 6)) for cid, val in zip(course_ids, normalized, strict=True)},
        True,
    )
