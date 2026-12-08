from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass

from app.engine.popularity import compute_popularity_scores
from app.engine.types import CatalogSnapshot, CourseRecord, UserContext


@dataclass(frozen=True)
class SkillGapCourseMatch:
    course: CourseRecord
    score: float
    covered_missing_skills: tuple[str, ...]
    reason: str


@dataclass(frozen=True)
class SkillGapAnalysisResult:
    current_skills: tuple[str, ...]
    target_skills: tuple[str, ...]
    missing_skills: tuple[str, ...]
    coverage_percent: float
    items: tuple[SkillGapCourseMatch, ...]


_ROLE_DEFAULT_SKILLS: dict[str, tuple[str, ...]] = {
    "fullstack": ("TypeScript", "React", "Next.js", "NestJS", "PostgreSQL", "Docker"),
    "backend": ("TypeScript", "NestJS", "PostgreSQL", "Prisma", "Redis", "Docker"),
    "frontend": ("TypeScript", "React", "Next.js"),
    "ml": ("Python", "Machine Learning", "Scikit-learn", "FastAPI"),
    "data": ("Python", "PostgreSQL", "Machine Learning", "Scikit-learn"),
    "devops": ("Docker", "Redis", "PostgreSQL"),
}


def normalize_skill_token(value: str) -> str:
    """Normalizes skill names/slugs for consistent comparison (e.g., 'Next.js' -> 'nextjs')."""
    lowered = value.strip().lower()
    return re.sub(r"[^a-z0-9]+", "", lowered)


def _infer_target_skills(target_skills: Sequence[str], target_role: str | None) -> list[str]:
    seen_norm: set[str] = set()
    ordered: list[str] = []

    def add_token(token: str) -> None:
        cleaned = token.strip()
        norm = normalize_skill_token(cleaned)
        if cleaned and norm and norm not in seen_norm:
            seen_norm.add(norm)
            ordered.append(cleaned)

    for skill in target_skills:
        add_token(skill)

    if target_role:
        role_norm = target_role.strip().lower()
        for role_key, role_skills in _ROLE_DEFAULT_SKILLS.items():
            if role_key in role_norm:
                for rs in role_skills:
                    add_token(rs)

    return ordered


def analyze_skill_gap(
    snapshot: CatalogSnapshot,
    target_skills: Sequence[str],
    current_skills: Sequence[str] = (),
    target_role: str | None = None,
    user_context: UserContext | None = None,
    limit: int = 10,
) -> SkillGapAnalysisResult:
    """
    Computes missing skills between current + known user skills vs. target skills,
    and ranks eligible published courses covering those missing skills.
    """
    normalized_targets = _infer_target_skills(target_skills, target_role)
    if not normalized_targets:
        return SkillGapAnalysisResult(
            current_skills=(),
            target_skills=(),
            missing_skills=(),
            coverage_percent=100.0,
            items=(),
        )

    # Combine explicit currentSkills with UserSkill + completed course skills when user exists
    merged_current: list[str] = []
    seen_current_norm: set[str] = set()

    def register_current(name: str) -> None:
        cleaned = name.strip()
        norm = normalize_skill_token(cleaned)
        if cleaned and norm and norm not in seen_current_norm:
            seen_current_norm.add(norm)
            merged_current.append(cleaned)

    for s in current_skills:
        register_current(s)

    if user_context:
        for us in user_context.user_skills:
            register_current(us.skill_name)
        course_lookup = {c.id: c for c in snapshot.courses}
        for cid in sorted(user_context.completed_course_ids):
            completed_course = course_lookup.get(cid)
            if completed_course:
                for cs in completed_course.skills:
                    register_current(cs.name)

    missing_skills = [
        t for t in normalized_targets if normalize_skill_token(t) not in seen_current_norm
    ]
    missing_norm_to_display = {normalize_skill_token(m): m for m in missing_skills}

    covered_count = len(normalized_targets) - len(missing_skills)
    coverage_percent = round((covered_count / len(normalized_targets)) * 100.0, 1)

    if not missing_skills or not snapshot.courses:
        return SkillGapAnalysisResult(
            current_skills=tuple(merged_current),
            target_skills=tuple(normalized_targets),
            missing_skills=tuple(missing_skills),
            coverage_percent=coverage_percent,
            items=(),
        )

    popularity_scores = compute_popularity_scores(
        snapshot.courses, reference_time=snapshot.generated_at
    )
    eligible_courses: list[CourseRecord] = [
        c
        for c in snapshot.courses
        if not (user_context and c.id in user_context.completed_course_ids)
    ]

    ranked_items: list[SkillGapCourseMatch] = []
    total_missing = len(missing_skills)

    for course in eligible_courses:
        covered: list[str] = []
        covered_norms: set[str] = set()
        weight_sum = 0.0

        for cs in course.skills:
            n_name = normalize_skill_token(cs.name)
            n_slug = normalize_skill_token(cs.slug)
            matched_display = missing_norm_to_display.get(n_name) or missing_norm_to_display.get(
                n_slug
            )
            if matched_display and n_name not in covered_norms:
                covered_norms.add(n_name)
                covered.append(cs.name)
                weight_sum += min(1.5, max(0.5, cs.weight))

        # Also support keyword/tag fallback if a requested target skill matches course tags
        for tag in course.tags:
            n_tag = normalize_skill_token(tag)
            matched_display = missing_norm_to_display.get(n_tag)
            if matched_display and normalize_skill_token(matched_display) not in covered_norms:
                covered_norms.add(normalize_skill_token(matched_display))
                covered.append(matched_display)
                weight_sum += 0.6

        if not covered:
            continue

        coverage_ratio = len(covered) / total_missing
        focus_ratio = min(1.0, weight_sum / max(1, len(course.skills)))
        pop_prior = popularity_scores.get(course.id, 0.0)
        enrolled_demotion = (
            -0.05 if (user_context and course.id in user_context.active_course_ids) else 0.0
        )

        score = max(
            0.0,
            min(
                1.0,
                0.65 * coverage_ratio + 0.20 * focus_ratio + 0.15 * pop_prior + enrolled_demotion,
            ),
        )
        reason = (
            f"Covers {len(covered)} of {total_missing} missing target skill(s): "
            f"{', '.join(covered[:3])}"
        )
        ranked_items.append(
            SkillGapCourseMatch(
                course=course,
                score=round(score, 4),
                covered_missing_skills=tuple(covered),
                reason=reason,
            )
        )

    ranked_items.sort(
        key=lambda row: (
            -len(row.covered_missing_skills),
            -row.score,
            -row.course.average_rating,
            -row.course.enrollments_count,
            row.course.id,
        )
    )

    return SkillGapAnalysisResult(
        current_skills=tuple(merged_current),
        target_skills=tuple(normalized_targets),
        missing_skills=tuple(missing_skills),
        coverage_percent=coverage_percent,
        items=tuple(ranked_items[:limit]),
    )
