.PHONY: install dev-api dev-web lint test check build

install:
	cd backend && uv sync
	cd frontend && npm ci

dev-api:
	cd backend && uv run uvicorn app.main:app --reload --port 8000

dev-web:
	cd frontend && npm run dev

lint:
	cd backend && uv run ruff check . && uv run ruff format --check . && uv run mypy app
	cd frontend && npm run lint && npm run typecheck

test:
	cd backend && uv run pytest

check: lint test

build:
	cd frontend && npm run build
