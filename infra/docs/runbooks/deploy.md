# Runbook: Production Deploy

## Pre-Deploy Checks
1. Ensure CI on `main` is green (`backend`, `web`, `openapi-drift`, `playwright-smoke`).
2. Confirm no unreviewed schema/index changes require manual Atlas M0 capacity checks.
3. Confirm secrets in Render and Cloudflare Pages match [`../prod.md`](../prod.md).

## Standard Deploy (Automated via `.github/workflows/deploy.yml`)
1. Push or merge PR to `main`.
2. Workflow triggers `deploy-backend` (Render deploy hook) and waits for `/api/v1/health` to return HTTP `200` with `db: ok` and `storage: ok`.
3. Workflow builds `web/` with production `VITE_API_BASE_URL` and deploys to static hosting, verifying HTTP `200`.

## Manual Deploy
1. Trigger Render deploy from Render Dashboard (**Manual Deploy → Deploy latest commit**) or dispatch `.github/workflows/deploy.yml`.
2. Verify backend health and version:
   ```bash
   curl -sf https://<api-domain>/api/v1/health
   curl -sf https://<api-domain>/api/v1/version
   ```
3. Smoke-test login, dashboard summary load, and presigned document view on production web URL.
