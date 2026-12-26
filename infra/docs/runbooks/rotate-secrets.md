# Runbook: Secret Rotation (Including Legacy `.env` Remediation)

## 1. Legacy Prototype Remediation (Required Once)
`legacy/Client/.env` was committed to git in the pre-v1 repository and untracked via `git rm --cached legacy/Client/.env` during `M0-INF`.
- **Action required:** Do NOT reuse any MongoDB URI, JWT secret, or third-party API key that ever appeared in `legacy/Client/.env` or `legacy/Server/.env`. Rotate/revoke any active legacy credentials with their respective providers before production launch.

## 2. Rotating House v1 Secrets

| Secret | Impact of Rotation | Procedure |
|---|---|---|
| `JWT_SECRET` | Invalidates all active 15-min access JWTs (users silently refresh or re-login) | Generate 64-byte random secret → update backend host env → restart service. |
| `INTERNAL_JOB_SECRET` | Blocks cron calls until updated in both places | Generate new 32-byte secret → update backend env **and** GitHub Actions `INTERNAL_JOB_SECRET` together. |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | Breaks presigned URLs until restarted | Create new R2 API token → update backend env → restart → revoke old R2 token. |
| `EMAIL_API_KEY` | Breaks password reset emails | Generate new Resend/Brevo key → update backend env → test reset email → revoke old key. |
| `MONGODB_URI` | DB auth failure if rotated out of order | Create secondary Atlas DB user → update `MONGODB_URI` → restart backend → delete old Atlas DB user. |
| `BACKUP_ENCRYPTION_KEY` | Future backups use new key; **keep old key in password manager** to decrypt historical archives | Update GitHub secret `BACKUP_ENCRYPTION_KEY`; retain old key tagged by date for 90 days. |
| `ID_ENCRYPTION_KEY` | Existing `tenants.id_number` ciphertext cannot be decrypted with a new key without re-encryption | **Requires maintenance migration script** decrypting `tenants.id_number` with old key and re-encrypting with new key inside a transaction before removing the old key. |
