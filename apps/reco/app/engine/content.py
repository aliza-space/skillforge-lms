from __future__ import annotations

from collections.abc import Sequence

import numpy as np
import numpy.typing as npt
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from app.engine.types import CourseRecord, RecommendationResultItem, UserContext

_LEVEL_RANK: dict[str, int] = {
    "BEGINNER": 1,
    "INTERMEDIATE": 2,
    "ADVANCED": 3,
}


def _build_course_document(course: CourseRecord) -> str:
    """Constructs weighted metadata text for TF-IDF vectorization."""
    skills_text = " ".join(
        f"{s.name} {s.slug.replace('-', ' ')} {s.category}" for s in course.skills
    )
    tags_text = " ".join(t.replace("-", " ") for t in course.tags)
    parts = [
        course.title,
        course.title,  # boost title term weight
        course.subtitle or "",
        course.category,
        course.category,
        course.level.lower(),
        tags_text,
        tags_text,
        skills_text,
        skills_text,
        course.description,
    ]
    return " ".join(p for p in parts if p).strip()


def _skill_overlap_score(a: CourseRecord, b: CourseRecord) -> tuple[float, tuple[str, ...]]:
    """Computes weighted Jaccard/cosine overlap on explicit CourseSkill relations."""
    a_weights = {s.slug: max(0.1, s.weight) for s in a.skills}
    b_weights = {s.slug: max(0.1, s.weight) for s in b.skills}
    if not a_weights or not b_weights:
        return 0.0, ()

    shared = sorted(set(a_weights).intersection(b_weights))
    if not shared:
        return 0.0, ()

    dot = sum(a_weights[slug] * b_weights[slug] for slug in shared)
    norm_a = float(np.sqrt(sum(w * w for w in a_weights.values())))
    norm_b = float(np.sqrt(sum(w * w for w in b_weights.values())))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0, ()

    names_map = b.skill_names_by_slug
    matched_names = tuple(names_map.get(slug, slug) for slug in shared)
    return float(min(1.0, dot / (norm_a * norm_b))), matched_names


def _compute_tfidf_matrix(courses: Sequence[CourseRecord]) -> npt.NDArray[np.float64]:
    docs = [_build_course_document(c) for c in courses]
    if not any(docs):
        return np.zeros((len(courses), 1), dtype=np.float64)

    vectorizer = TfidfVectorizer(
        lowercase=True,
        stop_words="english",
        ngram_range=(1, 2),
        max_features=4000,
    )
    try:
        matrix = vectorizer.fit_transform(docs)
        return np.asarray(cosine_similarity(matrix), dtype=np.float64)
    except ValueError:
        return np.eye(len(courses), dtype=np.float64)


def recommend_similar_courses(
    courses: Sequence[CourseRecord],
    target_course_id: str,
    limit: int = 6,
) -> list[RecommendationResultItem]:
    """
    Ranks published courses most similar to target_course_id using:
    - 0.65 TF-IDF metadata cosine similarity (title, subtitle, category, tags, skills, description)
    - 0.30 Weighted CourseSkill cosine overlap
    - 0.05 Level proximity + normalized Bayesian rating tie-breaker
    """
    course_index = {c.id: idx for idx, c in enumerate(courses)}
    if target_course_id not in course_index or len(courses) <= 1:
        return []

    target_idx = course_index[target_course_id]
    target_course = courses[target_idx]
    sim_matrix = _compute_tfidf_matrix(courses)
    target_level_rank = _LEVEL_RANK.get(target_course.level, 1)

    scored: list[RecommendationResultItem] = []
    for idx, candidate in enumerate(courses):
        if candidate.id == target_course_id:
            continue

        tfidf_sim = float(np.clip(sim_matrix[target_idx, idx], 0.0, 1.0))
        skill_sim, matched_skills = _skill_overlap_score(target_course, candidate)
        cand_rank = _LEVEL_RANK.get(candidate.level, 1)
        level_proximity = 1.0 - (abs(cand_rank - target_level_rank) * 0.35)
        rating_prior = (
            float(np.clip(candidate.average_rating / 5.0, 0.0, 1.0))
            if candidate.ratings_count > 0
            else 0.5
        )

        combined = float(
            np.clip(
                0.65 * tfidf_sim + 0.30 * skill_sim + 0.03 * level_proximity + 0.02 * rating_prior,
                0.0,
                1.0,
            )
        )

        if matched_skills:
            reason = f"Shares skills with {target_course.title}: {', '.join(matched_skills[:3])}"
        elif candidate.category == target_course.category:
            reason = f"Related {candidate.category} course matching {target_course.title}"
        else:
            reason = f"Similar curriculum themes to {target_course.title}"

        scored.append(
            RecommendationResultItem(
                course=candidate,
                score=round(combined, 4),
                reason=reason,
                matched_skills=matched_skills,
            )
        )

    scored.sort(
        key=lambda item: (
            -item.score,
            -item.course.average_rating,
            -item.course.enrollments_count,
            item.course.id,
        )
    )
    return scored[:limit]


def compute_user_content_scores(
    courses: Sequence[CourseRecord],
    user_context: UserContext,
) -> tuple[dict[str, float], dict[str, tuple[str, ...]]]:
    """
    Computes normalized [0.0, 1.0] content affinity and matched skill names per candidate course.

    Signals used:
    - Positive seed courses: completed, active, wishlisted, highly rated, and positive interactions
    - Negative penalty seeds: dropped-only courses and low ratings (stars <= 2)
    - Explicit UserSkill slugs + natural progression bonus from current proficiency
    """
    if not courses:
        return {}, {}

    if not user_context.has_history_or_skills:
        return {c.id: 0.0 for c in courses}, {c.id: () for c in courses}

    course_by_id = {c.id: c for c in courses}
    idx_by_id = {c.id: idx for idx, c in enumerate(courses)}
    sim_matrix = _compute_tfidf_matrix(courses)

    # Build weighted positive/negative seed courses for user profile projection
    seed_weights: dict[str, float] = {}
    for cid in user_context.completed_course_ids:
        if cid in idx_by_id:
            seed_weights[cid] = seed_weights.get(cid, 0.0) + 1.0
    for cid in user_context.active_course_ids:
        if cid in idx_by_id:
            seed_weights[cid] = seed_weights.get(cid, 0.0) + 1.15
    for cid in user_context.wishlisted_course_ids:
        if cid in idx_by_id:
            seed_weights[cid] = seed_weights.get(cid, 0.0) + 0.85
    for cid, stars in user_context.ratings_by_course.items():
        if cid in idx_by_id:
            if stars >= 4:
                seed_weights[cid] = seed_weights.get(cid, 0.0) + (0.6 if stars == 4 else 1.0)
            elif stars <= 2:
                seed_weights[cid] = seed_weights.get(cid, 0.0) - (0.7 if stars == 1 else 0.4)
    for cid in user_context.dropped_course_ids:
        if cid in idx_by_id and cid not in user_context.ratings_by_course:
            seed_weights[cid] = seed_weights.get(cid, 0.0) - 0.35
    for cid, w in user_context.positive_interaction_weights.items():
        if cid in idx_by_id:
            seed_weights[cid] = seed_weights.get(cid, 0.0) + min(1.0, w * 0.25)

    # User explicit skills + skills from positive seed courses
    desired_skills: dict[str, float] = {}
    user_skill_levels: dict[str, int] = {}
    for us in user_context.user_skills:
        desired_skills[us.skill_slug] = max(desired_skills.get(us.skill_slug, 0.0), 1.0)
        user_skill_levels[us.skill_slug] = _LEVEL_RANK.get(us.proficiency_level, 1)

    for cid, weight in seed_weights.items():
        if weight > 0 and cid in course_by_id:
            for s in course_by_id[cid].skills:
                desired_skills[s.slug] = max(desired_skills.get(s.slug, 0.0), 0.7)

    # Determine learner baseline level from user_skills & completed/active courses
    known_ranks: list[int] = list(user_skill_levels.values())
    for cid in user_context.completed_course_ids:
        if cid in course_by_id:
            known_ranks.append(min(3, _LEVEL_RANK.get(course_by_id[cid].level, 1) + 1))
    for cid in user_context.active_course_ids:
        if cid in course_by_id:
            known_ranks.append(_LEVEL_RANK.get(course_by_id[cid].level, 1))
    target_rank = int(round(float(np.mean(known_ranks)))) if known_ranks else 1

    positive_seeds = [(cid, w) for cid, w in seed_weights.items() if w > 0]
    negative_seeds = [(cid, abs(w)) for cid, w in seed_weights.items() if w < 0]
    pos_denom = sum(w for _, w in positive_seeds)
    neg_denom = sum(w for _, w in negative_seeds)

    scores: dict[str, float] = {}
    matched_map: dict[str, tuple[str, ...]] = {}

    for idx, candidate in enumerate(courses):
        text_score = 0.0
        if pos_denom > 0:
            pos_sim = (
                sum(w * float(sim_matrix[idx_by_id[cid], idx]) for cid, w in positive_seeds)
                / pos_denom
            )
            text_score = float(np.clip(pos_sim, 0.0, 1.0))

        neg_penalty = 0.0
        if neg_denom > 0:
            neg_sim = (
                sum(w * float(sim_matrix[idx_by_id[cid], idx]) for cid, w in negative_seeds)
                / neg_denom
            )
            neg_penalty = float(np.clip(neg_sim * 0.35, 0.0, 0.35))

        matched_names: list[str] = []
        skill_score = 0.0
        if desired_skills and candidate.skills:
            cand_slugs = {s.slug: s for s in candidate.skills}
            shared_slugs = sorted(slug for slug in desired_skills if slug in cand_slugs)
            matched_names = [cand_slugs[slug].name for slug in shared_slugs]
            total_desired_weight = sum(desired_skills.values())
            matched_weight = sum(desired_skills[slug] for slug in shared_slugs)
            coverage_ratio = (
                matched_weight / total_desired_weight if total_desired_weight > 0 else 0.0
            )
            density_ratio = len(shared_slugs) / len(cand_slugs)
            skill_score = float(np.clip(0.65 * coverage_ratio + 0.35 * density_ratio, 0.0, 1.0))

        cand_rank = _LEVEL_RANK.get(candidate.level, 1)
        level_score = max(0.0, 1.0 - abs(cand_rank - target_rank) * 0.35)

        if positive_seeds and desired_skills:
            raw = 0.45 * text_score + 0.45 * skill_score + 0.10 * level_score - neg_penalty
        elif positive_seeds:
            raw = 0.85 * text_score + 0.15 * level_score - neg_penalty
        elif desired_skills:
            # Explicit UserSkills only (cold-start interaction history, non-empty skills)
            raw = 0.80 * skill_score + 0.20 * level_score
        else:
            raw = max(0.0, 0.20 * level_score - neg_penalty)

        scores[candidate.id] = float(round(float(np.clip(raw, 0.0, 1.0)), 6))
        matched_map[candidate.id] = tuple(matched_names)

    return scores, matched_map
