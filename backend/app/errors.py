"""Contract-compatible error responses.

Frontend LiveSarService reads `error.message`, `message` or string `error`.
All errors return {"error": {"code", "message", "details"?, "requestId"}}.
"""

from __future__ import annotations

import uuid

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


def _request_id() -> str:
    return f"req-{uuid.uuid4().hex[:12]}"


def error_response(status_code: int, code: str, message: str, details=None, headers=None) -> JSONResponse:
    error = {
        "code": code,
        "message": message,
        "requestId": _request_id(),
    }
    if details is not None:
        error["details"] = details
    return JSONResponse(status_code=status_code, content={"error": error}, headers=headers)


STATUS_CODES = {
    400: "BAD_REQUEST",
    401: "UNAUTHORIZED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    409: "CONFLICT",
    422: "VALIDATION_ERROR",
    429: "RATE_LIMITED",
    500: "INTERNAL_ERROR",
    503: "SERVICE_UNAVAILABLE",
}


def register_error_handlers(app: FastAPI) -> None:
    async def _http_exception_handler(_request: Request, exc: HTTPException | StarletteHTTPException):
        code = STATUS_CODES.get(exc.status_code, "HTTP_ERROR")
        message = exc.detail if isinstance(exc.detail, str) else "Request failed."
        return error_response(exc.status_code, code, message, headers=getattr(exc, "headers", None))

    app.add_exception_handler(StarletteHTTPException, _http_exception_handler)
    app.add_exception_handler(HTTPException, _http_exception_handler)

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(_request: Request, exc: RequestValidationError):
        details = []
        for item in exc.errors():
            location = [str(part) for part in item.get("loc", ()) if part != "body"]
            details.append(
                {
                    "field": ".".join(location) or "request",
                    "issue": str(item.get("msg", "invalid value")),
                }
            )
        message = f"{details[0]['field']} {details[0]['issue']}" if details else "Request validation failed."
        return error_response(422, "VALIDATION_ERROR", message, details=details)

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(_request: Request, _exc: Exception):
        return error_response(500, "INTERNAL_ERROR", "Internal server error.")
