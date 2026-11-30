"""Central logging for the API: every record (app, uvicorn, requests) goes through here.

`APP_LOG_FORMAT=json` (default) writes one JSON object per line to stdout:

    {"ts": "2026-11-29T14:31:02.120Z", "level": "info", "service": "api", "logger": "app.http",
     "msg": "GET /api/v1/health 200", "method": "GET", "path": "/api/v1/health", "status": 200,
     "duration_ms": 1.4}

Fields passed with `logger.info("...", extra={"key": value})` become top-level keys.
`APP_LOG_FORMAT=text` keeps the readable one-line format for local development.
"""

import json
import logging
import sys
import time
import traceback
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any, Literal

from starlette.requests import Request
from starlette.responses import Response

SERVICE = "api"
LogFormat = Literal["json", "text"]

# attributes every LogRecord has; anything else on a record came from `extra=`
_RESERVED = set(vars(logging.makeLogRecord({}))) | {"message", "asctime", "color_message", "taskName"}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, Any] = {
            "ts": datetime.fromtimestamp(record.created, UTC)
            .isoformat(timespec="milliseconds")
            .replace("+00:00", "Z"),
            "level": record.levelname.lower(),
            "service": SERVICE,
            "logger": record.name,
            "msg": record.getMessage(),
        }
        for key, value in vars(record).items():
            if key not in _RESERVED and not key.startswith("_") and value is not None:
                entry[key] = value
        if record.exc_info:
            entry["error"] = {
                "type": record.exc_info[0].__name__ if record.exc_info[0] else None,
                "stack": "".join(traceback.format_exception(*record.exc_info)),
            }
        return json.dumps(entry, default=str, ensure_ascii=False)


TEXT_FORMAT = "%(asctime)s %(levelname)s %(name)s: %(message)s"


def configure_logging(level: str, fmt: LogFormat = "json") -> None:
    """Send every logger, uvicorn's included, through one stdout handler."""
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter() if fmt == "json" else logging.Formatter(TEXT_FORMAT))
    logging.basicConfig(level=level.upper(), handlers=[handler], force=True)
    # uvicorn installs its own handlers before the app is imported: hand them over to the root one
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        uv = logging.getLogger(name)
        uv.handlers.clear()
        uv.propagate = True
    # requests are logged by `log_requests` with structured fields instead
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)


def get_logger(name: str) -> logging.Logger:
    return logging.getLogger(name)


_http = get_logger("app.http")


async def log_requests(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
    """HTTP middleware: one record per request with method, path, status and duration."""
    start = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        _http.exception(
            "%s %s failed",
            request.method,
            request.url.path,
            extra={"method": request.method, "path": request.url.path, "status": 500},
        )
        raise
    duration = round((time.perf_counter() - start) * 1000, 1)
    status = response.status_code
    _http.log(
        logging.ERROR if status >= 500 else logging.WARNING if status >= 400 else logging.INFO,
        "%s %s %s",
        request.method,
        request.url.path,
        status,
        extra={
            "method": request.method,
            "path": request.url.path,
            "query": request.url.query or None,
            "status": status,
            "duration_ms": duration,
        },
    )
    return response
