# Trend

Trading trend-prediction app: a FastAPI service that trains and serves strategy models, and a Next.js frontend.

```
backend/    FastAPI + model pipeline (Python 3.13, managed by uv)
frontend/   Next.js (App Router, TypeScript, Tailwind)
.project-docs/old/   legacy script + raw NIFTY 50 minute dataset (git-ignored, local only)
```

## Requirements

- [uv](https://docs.astral.sh/uv/) (installs Python 3.13 automatically)
- Node.js ≥ 20.9 (version in `frontend/.nvmrc`)

## Setup

```bash
make install
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local
```

## Run

```bash
make dev-api    # http://localhost:8000  (docs at /docs)
make dev-web    # http://localhost:3000
```

## Quality

```bash
make check      # ruff, mypy, pytest, eslint, tsc
```

## Status

Boilerplate only. Next: strategy definition, model training/evaluation in `backend/app/ml`, and prediction APIs.
The frontend stays minimal until the model and APIs are settled.
