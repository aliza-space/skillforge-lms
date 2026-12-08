from __future__ import annotations

import os
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("RECO_INTERNAL_API_KEY", "test_internal_api_key_at_least_16")
os.environ.setdefault(
    "RECO_READONLY_DATABASE_URL",
    "postgresql://reco_readonly:testpass@localhost:5432/lms_platform",
)

from app.core.config import Settings  # noqa: E402
from app.engine.types import (  # noqa: E402
    CatalogSnapshot,
    CourseRecord,
    CourseSkillRecord,
    InteractionAffinityRow,
    UserContext,
    UserSkillRecord,
)


def make_skill(
    slug: str, name: str, category: str = "Backend", level: str = "INTERMEDIATE"
) -> CourseSkillRecord:
    return CourseSkillRecord(
        skill_id=f"skill-{slug}",
        slug=slug,
        name=name,
        category=category,
        weight=1.0,
        target_level=level,
    )


def make_course(
    course_id: str,
    title: str,
    category: str = "Backend Engineering",
    level: str = "INTERMEDIATE",
    tags: tuple[str, ...] = ("python", "api"),
    skills: tuple[CourseSkillRecord, ...] = (),
    average_rating: float = 4.5,
    ratings_count: int = 10,
    enrollments_count: int = 50,
    recent_interactions: int = 20,
    days_ago: int = 10,
    description: str = "Hands-on production engineering course.",
) -> CourseRecord:
    now = datetime(2026, 12, 7, tzinfo=UTC)
    return CourseRecord(
        id=course_id,
        title=title,
        subtitle=f"{title} subtitle",
        slug=title.lower().replace(" ", "-"),
        description=description,
        category=category,
        tags=tags,
        level=level,
        language="en",
        estimated_minutes=300,
        average_rating=average_rating,
        ratings_count=ratings_count,
        enrollments_count=enrollments_count,
        views_count=enrollments_count * 4,
        recent_interactions_count=recent_interactions,
        published_at=now - timedelta(days=days_ago),
        created_at=now - timedelta(days=days_ago + 2),
        instructor_name="Prof. Ada",
        skills=skills,
    )


class InMemoryRecoRepository:
    """Deterministic in-memory repository double for unit & API integration tests."""

    def __init__(
        self,
        snapshot: CatalogSnapshot,
        users: dict[str, UserContext] | None = None,
        healthy: bool = True,
    ) -> None:
        self.snapshot = snapshot
        self.users = users or {}
        self.healthy = healthy

    def check_health(self) -> bool:
        return self.healthy

    def fetch_published_course_ids(self) -> frozenset[str]:
        return frozenset(c.id for c in self.snapshot.courses)

    def fetch_catalog_snapshot(self) -> CatalogSnapshot:
        return self.snapshot

    def fetch_user_context(self, user_id: str) -> UserContext:
        return self.users.get(user_id, UserContext(user_id=user_id, exists=False))

    def is_course_published(self, course_id: str) -> bool:
        return any(c.id == course_id for c in self.snapshot.courses)

    def close(self) -> None:
        return None


class InMemoryCache:
    """In-memory Redis cache substitute for API tests."""

    def __init__(self, status: str = "up", fail_ops: bool = False) -> None:
        self.store: dict[str, dict[str, Any]] = {}
        self.status = status
        self.fail_ops = fail_ops

    @staticmethod
    def build_key(namespace: str, params: dict[str, Any]) -> str:
        from app.cache.redis_cache import RedisCacheService

        return RedisCacheService.build_key(namespace, params)

    def ping(self) -> str:
        return self.status

    def get_json(self, key: str) -> dict[str, Any] | None:
        if self.fail_ops:
            return None
        val = self.store.get(key)
        return dict(val) if val is not None else None

    def set_json(self, key: str, payload: dict[str, Any], ttl_seconds: int | None = None) -> None:
        if not self.fail_ops:
            self.store[key] = dict(payload)

    def invalidate_all(self) -> int:
        count = len(self.store)
        self.store.clear()
        return count

    def close(self) -> None:
        return None


@pytest.fixture()
def sample_snapshot() -> CatalogSnapshot:
    py = make_skill("python", "Python", "Programming", "BEGINNER")
    fastapi = make_skill("fastapi", "FastAPI", "Backend", "INTERMEDIATE")
    ml = make_skill("machine-learning", "Machine Learning", "Data Science", "ADVANCED")
    ts = make_skill("typescript", "TypeScript", "Programming", "BEGINNER")
    nestjs = make_skill("nestjs", "NestJS", "Backend", "INTERMEDIATE")
    docker = make_skill("docker", "Docker", "DevOps", "BEGINNER")

    c1 = make_course(
        "11111111-1111-1111-1111-111111111111",
        "Python Backend Foundations",
        category="Programming",
        level="BEGINNER",
        tags=("python", "backend"),
        skills=(py,),
        average_rating=4.8,
        ratings_count=30,
        enrollments_count=120,
        description="Learn Python idioms, typing, and clean backend APIs.",
    )
    c2 = make_course(
        "22222222-2222-2222-2222-222222222222",
        "FastAPI Microservices & Docker",
        category="Backend Engineering",
        level="INTERMEDIATE",
        tags=("python", "fastapi", "docker"),
        skills=(py, fastapi, docker),
        average_rating=4.9,
        ratings_count=20,
        enrollments_count=85,
        description="Build FastAPI microservices, Pydantic contracts, and containers.",
    )
    c3 = make_course(
        "33333333-3333-3333-3333-333333333333",
        "Machine Learning Recommender Systems",
        category="Machine Learning",
        level="ADVANCED",
        tags=("python", "ml", "recommenders"),
        skills=(py, ml, fastapi),
        average_rating=4.6,
        ratings_count=12,
        enrollments_count=40,
        description="TF-IDF, cosine similarity, and collaborative filtering in Python.",
    )
    c4 = make_course(
        "44444444-4444-4444-4444-444444444444",
        "TypeScript & NestJS API Engineering",
        category="Backend Engineering",
        level="INTERMEDIATE",
        tags=("typescript", "nestjs"),
        skills=(ts, nestjs),
        average_rating=4.2,
        ratings_count=8,
        enrollments_count=30,
        description="Design modular NestJS backends with TypeScript and Prisma.",
    )
    c5 = make_course(
        "55555555-5555-5555-5555-555555555555",
        "Brand New Docker Course",
        category="DevOps",
        level="BEGINNER",
        tags=("docker", "containers"),
        skills=(docker,),
        average_rating=0.0,
        ratings_count=0,
        enrollments_count=0,
        recent_interactions=0,
        days_ago=1,
        description="Fresh introductory course on Docker Compose networking.",
    )

    u1 = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    u2 = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
    affinities = (
        InteractionAffinityRow(user_id=u1, course_id=c1.id, weight=4.0),
        InteractionAffinityRow(user_id=u1, course_id=c2.id, weight=3.5),
        InteractionAffinityRow(user_id=u2, course_id=c1.id, weight=4.0),
        InteractionAffinityRow(user_id=u2, course_id=c2.id, weight=3.5),
        InteractionAffinityRow(user_id=u2, course_id=c3.id, weight=3.0),
    )

    return CatalogSnapshot(
        courses=(c1, c2, c3, c4, c5),
        affinities=affinities,
        generated_at=datetime(2026, 12, 7, tzinfo=UTC),
    )


@pytest.fixture()
def sample_users(sample_snapshot: CatalogSnapshot) -> dict[str, UserContext]:
    c1, c2, c3, c4, _ = sample_snapshot.courses
    return {
        "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa": UserContext(
            user_id="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            exists=True,
            user_skills=(UserSkillRecord("python", "Python", "INTERMEDIATE", "SELF_REPORTED"),),
            completed_course_ids=frozenset({c1.id}),
            active_course_ids=frozenset({c2.id}),
            dropped_course_ids=frozenset({c4.id}),
            wishlisted_course_ids=frozenset({c3.id}),
            ratings_by_course={c1.id: 5, c4.id: 1},
            positive_interaction_weights={c3.id: 0.75},
        ),
        "cccccccc-cccc-cccc-cccc-cccccccccccc": UserContext(
            user_id="cccccccc-cccc-cccc-cccc-cccccccccccc",
            exists=True,
            positive_interaction_weights={c4.id: 0.5},  # viewed c4 only, not enrolled
        ),
    }


@pytest.fixture()
def test_settings() -> Settings:
    return Settings(
        APP_ENV="test",
        RECO_INTERNAL_API_KEY="test_internal_api_key_at_least_16",
        RECO_READONLY_DATABASE_URL="postgresql://reco_readonly:testpass@localhost:5432/lms_platform",
        REDIS_URL=None,
    )
