from datetime import UTC, datetime
from http import HTTPStatus
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


class AppError(Exception):
    """Domain/service error rendered with the canonical FSD 2 error envelope."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str | list[str],
    ) -> None:
        super().__init__(str(message))
        self.status_code = status_code
        self.code = code
        self.message = message


def build_error_payload(
    status_code: int,
    code: str,
    message: str | list[str],
    path: str,
) -> dict[str, Any]:
    """Builds the canonical FSD 2 error response payload."""
    try:
        error_phrase = HTTPStatus(status_code).phrase
    except ValueError:
        error_phrase = "Error"

    return {
        "statusCode": status_code,
        "error": error_phrase,
        "code": code,
        "message": message,
        "path": path,
        "timestamp": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
    }


def register_exception_handlers(app: FastAPI) -> None:
    """Registers consistent exception handlers preventing trace or secret leakage."""

    @app.exception_handler(AppError)
    async def handle_app_error(request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content=build_error_payload(
                status_code=exc.status_code,
                code=exc.code,
                message=exc.message,
                path=request.url.path,
            ),
        )

    @app.exception_handler(HTTPException)
    async def handle_http_exception(request: Request, exc: HTTPException) -> JSONResponse:
        detail = exc.detail if isinstance(exc.detail, str | list) else "Request failed"
        return JSONResponse(
            status_code=exc.status_code,
            content=build_error_payload(
                status_code=exc.status_code,
                code="HTTP_ERROR",
                message=detail,
                path=request.url.path,
            ),
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        messages = [
            f"{'.'.join(str(loc) for loc in err.get('loc', []))}: {err.get('msg', 'Invalid value')}"
            for err in exc.errors()
        ]
        return JSONResponse(
            status_code=422,
            content=build_error_payload(
                status_code=422,
                code="VALIDATION_ERROR",
                message=messages or ["Invalid request parameters"],
                path=request.url.path,
            ),
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, _exc: Exception) -> JSONResponse:
        return JSONResponse(
            status_code=500,
            content=build_error_payload(
                status_code=500,
                code="INTERNAL_SERVER_ERROR",
                message="An unexpected internal error occurred",
                path=request.url.path,
            ),
        )
