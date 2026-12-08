from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, model_validator


class RecommendedCourseItem(BaseModel):
    """Canonical recommendation item matching API_SPECIFICATION.md."""

    courseId: str
    title: str
    slug: str
    category: str
    level: str
    averageRating: float
    ratingsCount: int
    enrollmentsCount: int
    score: float = Field(ge=0.0, le=1.0)
    reason: str
    matchedSkills: list[str] = Field(default_factory=list)


class RecommendationListResponse(BaseModel):
    """Response envelope for /recommend/user, /recommend/similar, and /recommend/trending."""

    strategy: Literal["HYBRID", "CONTENT_SIMILARITY", "COLD_START", "TRENDING"]
    cached: bool
    generatedAt: datetime
    items: list[RecommendedCourseItem]


class SkillGapRequest(BaseModel):
    """Validated payload for POST /recommend/skillgap."""

    targetSkills: list[str] = Field(default_factory=list, max_length=30)
    currentSkills: list[str] = Field(default_factory=list, max_length=30)
    targetRole: str | None = Field(default=None, min_length=2, max_length=80)
    userId: UUID | None = None
    limit: int = Field(default=10, ge=1, le=50)

    @model_validator(mode="after")
    def validate_targets(self) -> SkillGapRequest:
        has_skills = any(s.strip() for s in self.targetSkills)
        has_role = bool(self.targetRole and self.targetRole.strip())
        if not has_skills and not has_role:
            raise ValueError("At least one non-empty targetSkills entry or targetRole is required")
        return self


class SkillGapCourseItem(BaseModel):
    """Recommended course addressing missing target skills."""

    courseId: str
    title: str
    slug: str
    category: str
    level: str
    averageRating: float
    score: float = Field(ge=0.0, le=1.0)
    coveredMissingSkills: list[str]
    reason: str


class SkillGapResponse(BaseModel):
    """Response envelope for POST /recommend/skillgap matching API_SPECIFICATION.md."""

    strategy: Literal["SKILL_GAP"] = "SKILL_GAP"
    cached: bool
    generatedAt: datetime
    currentSkills: list[str]
    targetSkills: list[str]
    missingSkills: list[str]
    coveragePercent: float = Field(ge=0.0, le=100.0)
    items: list[SkillGapCourseItem]


class CacheRefreshResponse(BaseModel):
    """Cache invalidation response."""

    clearedKeys: int
    refreshedAt: datetime
