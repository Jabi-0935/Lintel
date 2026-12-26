# Runbook: Incident Response Checklist

## Severity Triage
- **P1 (Outage / Data Integrity)**: API down (`5xx`), `/health` failing, suspected cross-owner leak, or ledger mismatch.
- **P2 (Degraded)**: Cold-start timeouts, email delivery failures, document upload/download errors, missed daily rent job.

## Immediate Steps
1. **Check Health & Status**:
   - `curl -i https://<api-domain>/api/v1/health`
   - Check Render logs (filter by `request_id` from user error response), MongoDB Atlas status, Cloudflare R2 status, and Sentry issues.
2. **Isolate & Contain**:
   - If a deploy caused the regression → execute [`rollback.md`](./rollback.md).
   - If a secret may be compromised → execute [`rotate-secrets.md`](./rotate-secrets.md).
   - If `/internal/jobs/run-daily` failed → verify `INTERNAL_JOB_SECRET`, wake `/health`, and manually re-run `.github/workflows/backup.yml` (`daily-jobs`) or `POST /api/v1/internal/jobs/run-daily`. Rent generation is idempotent.
3. **Ledger Discrepancy Investigation**:
   - Never manually edit `charges`, `payments`, or `allocations` directly in MongoDB.
   - Inspect `audit_logs` for the affected `tenancy_id` / entity IDs.
   - Re-verify domain invariants against `GET /api/v1/tenancies/{id}/ledger`.
4. **Post-Incident**:
   - Document root cause, timeline, and preventative test/monitoring action in `memory/session-log.md`.
