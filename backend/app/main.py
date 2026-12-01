import asyncio
import contextlib
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from app.api.v1.router import api_router
from app.core.config import get_settings
from app.core.logging import configure_logging, get_logger, log_requests
from app.services.bar_store import BarStore
from app.services.data_sync import DataSync

logger = get_logger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    settings.artifacts_dir.mkdir(parents=True, exist_ok=True)
    app.state.bars = BarStore.from_dir(settings.data_dir)

    def reload_bars() -> None:
        app.state.bars = BarStore.from_dir(settings.data_dir)

    app.state.sync = sync = DataSync(settings, on_change=reload_bars)
    auto = asyncio.create_task(sync.auto_loop()) if settings.auto_sync else None
    logger.info(
        "Starting %s v%s (%s)",
        settings.name,
        settings.version,
        settings.env,
        extra={"version": settings.version},
    )
    yield
    if auto:
        auto.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await auto
    logger.info("Shutting down")


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level, settings.log_format)

    app = FastAPI(
        title=settings.name,
        version=settings.version,
        debug=settings.debug,
        lifespan=lifespan,
        docs_url=None if settings.is_production else "/docs",
        redoc_url=None,
        openapi_url=None if settings.is_production else "/openapi.json",
    )
    app.add_middleware(GZipMiddleware, minimum_size=1024)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.middleware("http")(log_requests)
    app.include_router(api_router, prefix=settings.api_prefix)
    return app


app = create_app()
