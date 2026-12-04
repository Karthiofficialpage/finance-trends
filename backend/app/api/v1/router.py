from fastapi import APIRouter

from app.api.v1.routes import chart, data, health, level_break, strategy, working

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(strategy.router)
api_router.include_router(data.router)
api_router.include_router(working.router)
api_router.include_router(level_break.router)
api_router.include_router(chart.router)
