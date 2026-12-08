from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime


@dataclass(frozen=True)
class CourseSkillRecord:
    """Skill associated with a course."""

    skill_id: str
    slug: str
    name: str
    category: str
    weight: float
    target_level: str


@dataclass(frozen=True)
class CourseRecord:
    """Published course metadata and aggregate metrics."""

    id: str
    title: str
    subtitle: str | None
    slug: str
    description: str
    category: str
    tags: tuple[str, ...]
    level: str
    language: str
    estimated_minutes: int
    average_rating: float
    ratings_count: int
    enrollments_count: int
    views_count: int
    recent_interactions_count: int
    published_at: datetime | None
    created_at: datetime
    instructor_name: str
    skills: tuple[CourseSkillRecord, ...] = field(default_factory=tuple)

    @property
    def skill_slugs(self) -> tuple[str, ...]:
        return tuple(s.slug for s in self.skills)

    @property
    def skill_names_by_slug(self) -> dict[str, str]:
        return {s.slug: s.name for s in self.skills}


@dataclass(frozen=True)
class UserSkillRecord:
    """User skill profile entry from PostgreSQL UserSkill."""

    skill_slug: str
    skill_name: str
    proficiency_level: str
    source: str


@dataclass(frozen=True)
class InteractionAffinityRow:
    """Weighted behavioral interaction affinity between a user and a course."""

    user_id: str
    course_id: str
    weight: float


@dataclass(frozen=True)
class UserContext:
    """Authoritative user behavioral and skill state from PostgreSQL."""

    user_id: str
    exists: bool
    user_skills: tuple[UserSkillRecord, ...] = field(default_factory=tuple)
    active_course_ids: frozenset[str] = field(default_factory=frozenset)
    completed_course_ids: frozenset[str] = field(default_factory=frozenset)
    dropped_course_ids: frozenset[str] = field(default_factory=frozenset)
    wishlisted_course_ids: frozenset[str] = field(default_factory=frozenset)
    ratings_by_course: dict[str, int] = field(default_factory=dict)
    positive_interaction_weights: dict[str, float] = field(default_factory=dict)

    @property
    def has_history_or_skills(self) -> bool:
        return bool(
            self.user_skills
            or self.active_course_ids
            or self.completed_course_ids
            or self.dropped_course_ids
            or self.wishlisted_course_ids
            or self.ratings_by_course
            or self.positive_interaction_weights
        )


@dataclass(frozen=True)
class CatalogSnapshot:
    """Read-only point-in-time snapshot of published courses and CF interaction rows."""

    courses: tuple[CourseRecord, ...]
    affinities: tuple[InteractionAffinityRow, ...]
    generated_at: datetime


@dataclass(frozen=True)
class RecommendationResultItem:
    """Scored course recommendation item before schema serialization."""

    course: CourseRecord
    score: float
    reason: str
    matched_skills: tuple[str, ...]
