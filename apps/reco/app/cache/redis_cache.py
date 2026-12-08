from __future__ import annotations

import contextlib
import hashlib
import json
import logging
import time
from typing import Any, cast

import redis

logger = logging.getLogger(__name__)


class RedisCacheService:
    """Optional Redis JSON cache with fast cooldown circuit-breaker when Redis is unavailable."""

    KEY_PREFIX = "reco:v1"
    _COOLDOWN_SECONDS = 5.0

    def __init__(self, redis_url: str | None, ttl_seconds: int) -> None:
        self._ttl_seconds = ttl_seconds
        self._client: redis.Redis | None = None
        self._backoff_until: float = 0.0
        if redis_url:
            try:
                self._client = redis.Redis.from_url(
                    redis_url,
                    decode_responses=True,
                    socket_connect_timeout=0.3,
                    socket_timeout=0.3,
                    retry_on_timeout=False,
                )
            except Exception as exc:
                logger.warning(
                    "Invalid Redis URL configured; caching disabled",
                    extra={"reason": type(exc).__name__},
                )
                self._client = None

    def _in_cooldown(self) -> bool:
        return time.monotonic() < self._backoff_until

    def _trip_cooldown(self) -> None:
        self._backoff_until = time.monotonic() + self._COOLDOWN_SECONDS

    @staticmethod
    def build_key(namespace: str, params: dict[str, Any]) -> str:
        canonical = json.dumps(params, sort_keys=True, default=str)
        digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:24]
        return f"{RedisCacheService.KEY_PREFIX}:{namespace}:{digest}"

    def ping(self) -> str:
        if not self._client:
            return "disabled"
        try:
            ok = bool(self._client.ping())
            if ok:
                self._backoff_until = 0.0
                return "up"
            self._trip_cooldown()
            return "down"
        except Exception:
            self._trip_cooldown()
            return "down"

    def get_json(self, key: str) -> dict[str, Any] | None:
        if not self._client or self._ttl_seconds <= 0 or self._in_cooldown():
            return None
        try:
            raw = self._client.get(key)
            if not raw:
                return None
            parsed = json.loads(str(raw))
            return parsed if isinstance(parsed, dict) else None
        except Exception as exc:
            self._trip_cooldown()
            logger.warning("Redis cache read failed", extra={"reason": type(exc).__name__})
            return None

    def set_json(self, key: str, payload: dict[str, Any], ttl_seconds: int | None = None) -> None:
        if not self._client or self._in_cooldown():
            return
        ttl = self._ttl_seconds if ttl_seconds is None else ttl_seconds
        if ttl <= 0:
            return
        try:
            self._client.setex(key, ttl, json.dumps(payload, default=str))
        except Exception as exc:
            self._trip_cooldown()
            logger.warning("Redis cache write failed", extra={"reason": type(exc).__name__})

    def invalidate_all(self) -> int:
        if not self._client or self._in_cooldown():
            return 0
        try:
            keys = list(self._client.scan_iter(match=f"{self.KEY_PREFIX}:*"))
            if not keys:
                return 0
            deleted = cast(int, self._client.delete(*keys))
            return int(deleted)
        except Exception as exc:
            self._trip_cooldown()
            logger.warning("Redis cache invalidation failed", extra={"reason": type(exc).__name__})
            return 0

    def close(self) -> None:
        if self._client:
            with contextlib.suppress(Exception):
                cast(Any, self._client).close()
