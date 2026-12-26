# House v1

Owner-only property, tenancy, rent ledger, utility billing, and document management web application.

## Quickstart (< 10 lines)
```bash
cp .env.example .env
make up                  # starts MongoDB 7 RS (rs0), MinIO (house-docs), Mailpit
cd backend && uv sync --all-extras && uv run uvicorn app.main:app --reload --port 8000
cd web && pnpm install && pnpm dev
# Or run everything together: make dev
```

## Local Services & Ports
| Service | Endpoint / URL | Purpose |
|---|---|---|
| API (FastAPI) | `http://localhost:8000/api/v1` (Swagger `/docs` in dev) | Backend REST API |
| Web (Vite) | `http://localhost:5173` | Owner web app |
| MongoDB 7 (`rs0`) | `mongodb://localhost:27017/?replicaSet=rs0` | Replica-set DB (transactions enabled) |
| MinIO S3 / Console | `http://localhost:9000` / `http://localhost:9001` | Private `house-docs` bucket (`minioadmin` / `minioadmin123`) |
| Mailpit SMTP / UI | `localhost:1025` / `http://localhost:8025` | Local transactional email sink |

> **Windows + WSL2 note:** `Makefile` automatically routes `make up` / `make down` through `wsl -d Ubuntu` when `OS=Windows_NT`.

## Repository Layout
- `backend/` — FastAPI + Beanie + pure Python `app/domain/` engine
- `web/` — React 18 + TypeScript + Vite + Tailwind + shadcn/ui
- `design/` — Source-of-truth `tokens.json`, component specs, mockups, logos
- `infra/` — Docker Compose, Mongo/MinIO init, backup/restore scripts, deploy docs & runbooks
- `legacy/` — Read-only reference from previous prototype (do not extend)

## Legacy Secret Rotation Notice
`legacy/Client/.env` was previously tracked in git history and has been untracked via `git rm --cached` (without modifying `legacy/` on disk). Before deploying or reusing any credentials from the legacy prototype, rotate all legacy secrets (`JWT_SECRET`, database credentials, API keys) per [`infra/docs/runbooks/rotate-secrets.md`](infra/docs/runbooks/rotate-secrets.md).
