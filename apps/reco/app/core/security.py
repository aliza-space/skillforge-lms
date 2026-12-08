import hmac
from typing import Annotated

from fastapi import Request, Security
from fastapi.security import APIKeyHeader

from app.core.config import Settings
from app.core.errors import AppError

_api_key_header = APIKeyHeader(name="X-Internal-API-Key", auto_error=False)


def verify_internal_api_key(
    request: Request,
    provided_key: Annotated[str | None, Security(_api_key_header)],
) -> None:
    """Validates internal service requests via constant-time X-Internal-API-Key matching."""
    settings: Settings = request.app.state.settings
    if not provided_key or not hmac.compare_digest(
        provided_key.encode("utf-8"),
        settings.RECO_INTERNAL_API_KEY.encode("utf-8"),
    ):
        raise AppError(
            status_code=401,
            code="INVALID_INTERNAL_API_KEY",
            message="Missing or invalid X-Internal-API-Key header",
        )
