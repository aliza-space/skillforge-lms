from __future__ import annotations

import platform
from typing import Literal

from fastapi import APIRouter, Request, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel


class HealthResponse(BaseModel):
    status: Literal["ok"]
    service: str
    pythonVersion: str


class ReadinessResponse(BaseModel):
    status: Literal["ok", "degraded", "unavailable"]
    service: str
    database: Literal["up", "down"]
    redis: Literal["up", "down", "disabled"]


router = APIRouter(tags=["Health"])


@router.get("/health", response_model=HealthResponse)
@router.get("/internal/v1/health", response_model=HealthResponse, include_in_schema=False)
def liveness(request: Request) -> HealthResponse:
    """Liveness check disclosing no credentials or connection strings."""
    settings = request.app.state.settings
    return HealthResponse(
        status="ok",
        service=settings.RECO_SERVICE_NAME,
        pythonVersion=platform.python_version(),
    )


@router.get("/ready", response_model=ReadinessResponse)
@router.get("/internal/v1/ready", response_model=ReadinessResponse, include_in_schema=False)
def readiness(request: Request) -> JSONResponse:
    """Readiness probe verifying PostgreSQL (required) and Redis (optional)."""
    settings = request.app.state.settings
    repo = request.app.state.repo
    cache = request.app.state.cache

    db_ok = repo.check_health()
    redis_state = cache.ping()

    if not db_ok:
        payload = ReadinessResponse(
            status="unavailable",
            service=settings.RECO_SERVICE_NAME,
            database="down",
            redis=redis_state,
        )
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, content=payload.model_dump()
        )

    overall: Literal["ok", "degraded"] = "ok" if redis_state in {"up", "disabled"} else "degraded"
    payload = ReadinessResponse(
        status=overall,
        service=settings.RECO_SERVICE_NAME,
        database="up",
        redis=redis_state,
    )
    return JSONResponse(status_code=status.HTTP_200_OK, content=payload.model_dump())
