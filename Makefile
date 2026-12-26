.PHONY: up down logs ps verify-infra dev dev-api dev-web seed seed-perf test test-domain test-be test-fe test-e2e lint gen-openapi gen-client tokens backup restore

COMPOSE_FILE := infra/docker-compose.yml

ifeq ($(OS),Windows_NT)
	DOCKER_COMPOSE := wsl -d Ubuntu -- docker compose -f $(COMPOSE_FILE)
	SHELL_EXEC := powershell -NoProfile -Command
else
	DOCKER_COMPOSE := docker compose -f $(COMPOSE_FILE)
	SHELL_EXEC := bash -c
endif

up:
	$(DOCKER_COMPOSE) up -d --wait

down:
	$(DOCKER_COMPOSE) down

logs:
	$(DOCKER_COMPOSE) logs -f

ps:
	$(DOCKER_COMPOSE) ps

verify-infra:
	$(DOCKER_COMPOSE) exec -T mongo mongosh --quiet --file /scripts/verify-rs.js

dev: up
ifeq ($(OS),Windows_NT)
	powershell -NoProfile -Command "Start-Process -NoNewWindow uv -ArgumentList 'run','--directory','backend','uvicorn','app.main:app','--reload','--port','8000'; pnpm --filter web dev"
else
	bash -c "trap 'kill 0' EXIT; (cd backend && uv run uvicorn app.main:app --reload --port 8000) & (cd web && pnpm dev) & wait"
endif

dev-api:
	cd backend && uv run uvicorn app.main:app --reload --port 8000

dev-web:
	cd web && pnpm dev

seed:
	cd backend && uv run python scripts/seed.py

seed-perf:
	cd backend && uv run python scripts/seed.py --scale perf

test: test-domain test-be test-fe

test-domain:
	cd backend && uv run pytest tests/unit/domain --cov=app/domain --cov-report=term-missing --cov-fail-under=95

test-be:
	cd backend && uv run pytest

test-fe:
	cd web && pnpm test

test-e2e:
	cd web && pnpm exec playwright test

lint:
	cd backend && uv run ruff check . && uv run ruff format --check . && uv run pyright app/domain app/core
	cd web && pnpm lint && pnpm typecheck

gen-openapi:
	cd backend && uv run python scripts/export_openapi.py

gen-client:
	cd web && pnpm gen:api

tokens:
	cd web && pnpm tokens

backup:
ifeq ($(OS),Windows_NT)
	wsl -d Ubuntu -- bash infra/scripts/backup.sh
else
	bash infra/scripts/backup.sh
endif

restore:
ifeq ($(OS),Windows_NT)
	wsl -d Ubuntu -- bash infra/scripts/restore.sh $(ARCHIVE)
else
	bash infra/scripts/restore.sh $(ARCHIVE)
endif
