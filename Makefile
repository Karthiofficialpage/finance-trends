.PHONY: dev install data start check build app package dev-api dev-web extension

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

app:        ## production build of API + web on localhost (what Start Trend runs)
	./"Start Trend.command"

package:    ## zip code + market data to dist/ for friends
	uv run --project backend --no-dev --quiet python launcher/launch.py package

dev-api:
	cd backend && uv run uvicorn app.main:app --reload --port 8000

dev-web:
	cd frontend && npm run dev

extension:  ## build the Chrome extension into extension/dist (load it unpacked in Chrome)
	cd extension && npm install && npm run build
