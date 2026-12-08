from __future__ import annotations

import logging
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from app.cache.redis_cache import RedisCacheService
from app.core.config import Settings, get_settings
from app.core.errors import register_exception_handlers
from app.core.logging import configure_logging
from app.db.repository import PostgresRecoRepository, RecoDataRepository
from app.routers import health, recommend

logger = logging.getLogger(__name__)


def create_app(
    settings_override: Settings | None = None,
    repo_override: RecoDataRepository | None = None,
    cache_override: RedisCacheService | None = None,
) -> FastAPI:
    """Application factory supporting dependency injection for production and tests."""
    settings = settings_override or get_settings()
    configure_logging(settings.RECO_LOG_LEVEL)

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        application.state.settings = settings
        owns_repo = repo_override is None
        owns_cache = cache_override is None

        application.state.repo = (
            repo_override
            if repo_override is not None
            else PostgresRecoRepository(settings.RECO_READONLY_DATABASE_URL)
        )
        application.state.cache = (
            cache_override
            if cache_override is not None
            else RedisCacheService(settings.REDIS_URL, settings.RECO_CACHE_TTL_SECONDS)
        )
        logger.info("Recommendation microservice started", extra={"appEnv": settings.APP_ENV})
        try:
            yield
        finally:
            if owns_cache:
                application.state.cache.close()
            if owns_repo:
                application.state.repo.close()
            logger.info("Recommendation microservice shutdown complete")

    application = FastAPI(
        title="FSD 2 Internal Recommendation Microservice",
        version="0.1.0",
        docs_url="/docs" if settings.APP_ENV == "development" else None,
        redoc_url=None,
        lifespan=lifespan,
    )

    # Restrictive CORS: browser access is disallowed; empty origin list by default.
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=False,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type", "X-Internal-API-Key"],
    )

    @application.middleware("http")
    async def request_timing_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        start = time.perf_counter()
        response = await call_next(request)
        duration_ms = round((time.perf_counter() - start) * 1000.0, 2)
        logger.info(
            "HTTP request processed",
            extra={
                "method": request.method,
                "path": request.url.path,
                "statusCode": response.status_code,
                "durationMs": duration_ms,
            },
        )
        return response

    register_exception_handlers(application)
    application.include_router(health.router)
    application.include_router(recommend.router)
    return application


app = create_app()
