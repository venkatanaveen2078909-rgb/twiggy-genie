# Twiggy Genie — Production Runbook

## 1. Health & Readiness Checks
- **Liveness:** `GET /health` -> `{ "status": "ok" }` (200)
- **Readiness:** `GET /ready` -> checks PostgreSQL `SELECT 1` (200 when ready, 503 if DB unreachable)
- **Metrics:** `GET /metrics` -> JSON counts and latencies for HTTP routes, MCP tools, and background worker jobs

## 2. Database Migrations & Seed
```bash
npm run prisma:generate
npm run prisma:migrate
npm run seed
```
All seed operations use idempotent upserts preserving `R001`–`R120` and `D0001`–`D3000`.

## 3. Background Worker Recovery
- Order status transitions (`PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED`) are stored in `background_jobs` with unique `dedupe_key` (`order:<id>:<status>`).
- On startup, `OrderSimulatorWorker` resets stale `RUNNING` jobs older than 30 seconds back to `PENDING`, ensuring uninterrupted progression across restarts or redeployments.
- Failed jobs retry with exponential backoff up to `max_attempts = 5` before moving to `DEAD_LETTER`. Inspect dead-lettered jobs via:
  ```sql
  SELECT id, dedupe_key, attempts, last_error, updated_at
  FROM background_jobs WHERE status = 'DEAD_LETTER';
  ```

## 4. Database Backups & Restore
- **Backup:** `pg_dump --format=custom --no-owner "$DATABASE_URL" > twiggy_backup_$(date +%F).dump`
- **Restore:** `pg_restore --clean --if-exists --dbname="$DATABASE_URL" twiggy_backup_YYYY-MM-DD.dump`

## 5. Deployment & Rollback
1. Deploy `api` (always-on container running Express + `/mcp` + `OrderSimulatorWorker`) and `web` (Next.js App Router BFF + UI) with `docker compose up -d --build` or managed container host.
2. Verify `/ready` returns `200`, `POST /api/eval/token` mints a JWT, and `POST /mcp` responds to `initialize`.
3. **Rollback:** Re-deploy previous immutable container digest; Prisma migrations are forward-compatible (`ADD CONSTRAINT` / additive tables). If a migration rollback is required, restore from the pre-deploy `pg_dump` snapshot.

## 6. Manual Render Blueprint Deployment Checklist
1. Log in to Render → **New → Blueprint** → connect `https://github.com/venkatanaveen2078909-rgb/twiggy-genie` (`render.yaml`).
2. Confirm the 3 resources: `twiggy-genie-db` (PostgreSQL), `twiggy-genie-api` (always-on API + `/mcp` + `OrderSimulatorWorker`, health check `/ready`), and `twiggy-genie-web` (Next.js BFF + UI).
3. After the services are created, set the cross-service env vars:
   - On `twiggy-genie-api`: `CORS_ORIGIN=https://<your-web-domain>`
   - On `twiggy-genie-web`: `API_BASE_URL=https://<your-api-domain>`, `MCP_SERVER_URL=https://<your-api-domain>/mcp`, `NEXT_PUBLIC_API_URL=https://<your-api-domain>`, `GOOGLE_GENERATIVE_AI_API_KEY=<rotated-key>`
4. Verify live endpoints:
   - `curl https://<your-api-domain>/ready` → `200`, `database: "connected"`
   - `POST https://<your-api-domain>/api/eval/token` → returns `{ "token": "..." }`
   - `API_BASE_URL=https://<your-api-domain> npm run smoke:mcp` → verifies all 8 MCP tools end-to-end against the public deployment.

## 7. Gemini API Key Rotation Procedure
1. Open Google AI Studio → **API keys**.
2. Revoke/delete the previously exposed key (never assume editing `.env` revokes a key).
3. Generate a replacement key scoped to your project.
4. Update the replacement key **only** in:
   - Local `.env` and `apps/web/.env.local` (both gitignored)
   - Hosting provider secret env vars (`GOOGLE_GENERATIVE_AI_API_KEY`)
   - GitHub repository secret (`Settings → Secrets and variables → Actions → GOOGLE_GENERATIVE_AI_API_KEY`) for the manual `.github/workflows/evals.yml` workflow.
