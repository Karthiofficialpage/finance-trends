.PHONY: dev install data start check build dev-api dev-web

dev:        ## install what's missing, prepare data, run API + web
	./dev.sh

install:
	./dev.sh setup

data:
	./dev.sh data

start:
	./dev.sh start

check:
	./dev.sh check

build:
	cd frontend && npm run build

dev-api:
	cd backend && uv run uvicorn app.main:app --reload --port 8000

dev-web:
	cd frontend && npm run dev
