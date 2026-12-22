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
