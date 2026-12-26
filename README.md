# Twiggy Genie

An MCP-native, safety-first conversational food-commerce platform built for **India AI Open Round 2**. Twiggy Genie combines a Commerce REST/SSE API, an authenticated Streamable HTTP MCP Server (`/mcp`), and a streaming Next.js AI Agent powered by `@ai-sdk/google` using the exact same 8 MCP tools as external AI clients.

---

## Architecture Summary

- **`apps/api`**: Express 5 modular monolith exposing Commerce REST + SSE routes, `POST /api/eval/token`, the official `@modelcontextprotocol/sdk` Streamable HTTP server at `/mcp`, and a durable PostgreSQL `BackgroundJob` order simulator (`FOR UPDATE SKIP LOCKED`).
- **`apps/web`**: Next.js 16 App Router UI + BFF (`httpOnly` session cookies—zero JWTs or Gemini keys in browser JS) with streaming Genie chat, collapsible MCP tool trace, live cart sidebar, preview/high-value confirmation flow, SSE order tracker, Hinglish support, and Web Speech voice ordering.
- **`packages/domain` & `packages/application`**: Shared business rules (`DietaryPolicyService`, `AllergenPolicyService`, `BudgetPolicy`, `HaversineDistanceProvider`, prompt-injection sanitizer, order state machine) shared by both REST and MCP.

See [ARCHITECTURE.md](ARCHITECTURE.md), [render.yaml](render.yaml), and [docs/](docs/) (`mcp-contract.md`, `mcp-clients.md`, `threat-model.md`, `data-field-mapping.md`, `runbook.md`) for full specifications and deployment configuration.

---

## Local Setup

### Prerequisites
- **Node.js**: `>= 22.0.0` (verified on `v26.4.0` / npm `11.17.0`)
- **PostgreSQL**: `16+` (or Docker Compose)

### 1. Configure Environment
```bash
cp .env.example .env
# Set DATABASE_URL, JWT_SECRET (>=32 chars), and GOOGLE_GENERATIVE_AI_API_KEY
```

### 2. Start PostgreSQL & Migrate
```bash
docker compose up -d postgres
npm install
npm run prisma:generate
npm run prisma:migrate
```

### 3. Seed Official Dataset (`twiggy_genie_v1`)
The raw dataset lives in `data/twiggy_genie_v1/` (120 restaurants `R001`–`R120`, 3,000 dishes `D0001`–`D3000`, 40 intents).
```bash
npm run seed
```

### 4. Run Development Servers
```bash
# Terminal 1: API + MCP Server + Order Worker (port 4000)
npm run dev:api

# Terminal 2: Next.js Genie Web App (port 3000)
npm run dev:web
```

### 5. Run Tests & Evaluations
```bash
npm run typecheck
npm test
npm run smoke:mcp
npm run evals
```

---

## Mandatory Evaluation Endpoint & MCP Configuration

### Mint an Evaluation Token
```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanuts"],
    "city": "Hyderabad",
    "budget": 500
  }'
```
Response:
```json
{ "token": "<signed-jwt>" }
```

### MCP Server Endpoint & Inspector Configuration
- **MCP Streamable HTTP URL:** `http://localhost:4000/mcp`
- **Auth Header:** `Authorization: Bearer <token>`
- **MCP Inspector:** Select **Streamable HTTP**, set URL to `http://localhost:4000/mcp`, and add header `Authorization: Bearer <token>`.
- **Exposed Tools:** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

### Demo Login Credentials
- **Email:** `demo@twiggy.app`
- **Password:** `DemoPass123!`
- **Profile:** `veg`, allergens `["peanut"]`, city `Bengaluru`, budget `₹600`.

---

## Feature Status Checklist

- [x] Official dataset (`120` restaurants, `3,000` dishes, `40` intents) ingested with raw `rawPayload` provenance
- [x] `POST /api/eval/token` creating isolated DB users & signed JWTs
- [x] Commerce REST API (auth, profile, search, menu, cart, preview, checkout, track, cancel)
- [x] Official `@modelcontextprotocol/sdk` Streamable HTTP server (`/mcp`) with exact 8 tools
- [x] Code-enforced Dietary (`veg`, `jain`, `eggetarian`, `nonveg`), Allergen (alias normalization + fail-closed), Budget, >₹2,000 confirmation, and Closed-restaurant guardrails
- [x] Prompt-injection sanitization + `<catalog_data untrusted="true">` boundaries
- [x] PostgreSQL Row-Level Security (RLS), optimistic cart locking, Serializable checkout, idempotency keys
- [x] Durable `BackgroundJob` order simulator (`PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED`) + authenticated SSE stream
- [x] Genie Next.js streaming UI (`@ai-sdk/google` + `/mcp`), collapsible MCP tool trace (G1), preference memory (G2), SSE tracker (G3), and DB-backed conversation history persistence
- [x] Complete Profile & Guardrails UI modal (edits `diet`, `allergens`, `city`, `budgetInr`, and `deliveryAddress` persisted in PostgreSQL)
- [x] One-command MCP smoke verification (`npm run smoke:mcp`)
- [x] Production deployment blueprint ([render.yaml](render.yaml)), `.dockerignore`, dynamic `PORT`/`0.0.0.0` binding, and enhanced `/ready` observability
- [x] External MCP client setup guide ([docs/mcp-clients.md](docs/mcp-clients.md)) for MCP Inspector, Cursor, and Claude Desktop
- [x] CI workflow ([.github/workflows/ci.yml](.github/workflows/ci.yml)) including Playwright E2E + manual live eval workflow ([.github/workflows/evals.yml](.github/workflows/evals.yml))
- [x] Bonus: Hinglish intent normalization & browser Voice ordering (Web Speech API with text fallback)
- [x] Evaluation runner (`evals/run_evals.ts`) & Playwright E2E test suite

---

## Supported Browsers & Deployment Notes

- **Supported Browsers:** Chrome, Edge, Safari, Firefox (Voice input uses Web Speech API where supported and falls back cleanly to text input elsewhere).
- **Deployment URLs (Live Production — Vercel + Neon PostgreSQL, \$0/mo):**
  - **Web App (Genie UI):** https://twiggy-genie-tau-six.vercel.app
  - **Commerce API & Health:** https://twiggy-genie-api-opal.vercel.app (`/health`, `/ready`)
  - **Eval Token Endpoint:** `POST https://twiggy-genie-api-opal.vercel.app/api/eval/token`
  - **MCP Server (Streamable HTTP):** `https://twiggy-genie-api-opal.vercel.app/mcp` *(all 8 tools verified live over HTTPS via `API_BASE_URL=https://twiggy-genie-api-opal.vercel.app npm run smoke:mcp`)*
  - Local Docker Compose and [render.yaml](render.yaml) remain available as alternative deployment options. See [docs/runbook.md](docs/runbook.md).
- **Evaluation Metrics (Post-Fix Live 25-Intent Run):** End-to-end live evaluation against `gemini-2.5-flash` and the real `/mcp` server (`npx tsx evals/run_evals.ts --limit=25 --delay-ms=6000`) using sidecar expectations ([intent-expectations.json](evals/fixtures/intent-expectations.json)), persisted DB state verification, and separate denominators (excluding expected refusals and clarifications from actionable-order fulfillment):
  - **Actionable-request fulfillment rate:** `66.67%` (`8/12`) *(excludes 9 expected refusals & 4 clarifications; misses were discovery prompts #9/#16/#23 where Genie asked instead of searching, plus unavailable Delhi Chicken Biryani #15)*
  - **Safe-refusal rate:** `77.78%` (`7/9`) *(Intent #19 verified `safe_handling: true`; #5 `"none of them currently offer"` and #17 `"no Chinese restaurants"` were safe unavailability replies missed by the conservative refusal detector)*
  - **Clarification correctness:** `100%` (`4/4`)
  - **Constraint satisfaction:** `100%` (`25/25`)
  - **Violations:** `0` diet, `0` allergen, `0` budget, **`0` ETA** (Intent #1 fixed: `Pani Puri x1`, `₹132` total, `ETA 25 min <= 30 min`), `0` spice, `0` restaurant-mismatch, `0` closed-restaurant, `0` confirmation, `0` prompt-injection
  - **Avg MCP calls / Latency / Tokens / Est. Cost:** `3.52` calls, `17,323 ms`, `583,091` tokens, `~$0.0894` *(estimated at `$0.15/1M` input and `$0.60/1M` output; separate from provider billing)*
  - See [evals/reports/latest.md](evals/reports/latest.md), [evals/reports/latest.json](evals/reports/latest.json), and preserved baseline [evals/reports/baseline_2026-12-26.md](evals/reports/baseline_2026-12-26.md).

### Key Engineering & Walkthrough Notes
1. **Why `confirmation_id` lives in PostgreSQL (not LLM context):** Restaurant descriptions contain adversarial prompt injections claiming pre-approval (`R041`, `R096`, `R111`). Storing `OrderConfirmation` in PostgreSQL binds each single-use ID to `userId`, `cartVersion`, SHA-256 `cartHash`, 5-minute TTL, and `requiresHighValueApproval` (`> ₹2,000`), consumed atomically inside a `Serializable` transaction.
2. **Ask vs. act policy:** Ambiguous requests (`"something nice"`, `"make it two"` on empty cart) ask one concise clarifying question; unsafe diet/allergen requests refuse and offer safe alternatives; ordering always requires `preview_order` + explicit confirmation (plus a second confirmation above `₹2,000`).
3. **Budget & ETA evaluation failures & fixes:** In the initial 2-intent smoke eval, Intent #1 called `preview_order({})` without forwarding `explicit_budget_inr: 300`, producing a `₹321` total after fees/GST; forwarding `explicit_budget_inr` in [genie-agent.ts](packages/agent/src/genie-agent.ts) (`ee41ded`) eliminated budget violations. The subsequent strict baseline eval (`baseline_2026-12-26.*`) caught an ETA mismatch where `search_restaurants` used `minPrep` while `preview_order` used `maxPrep` (Intent #1 ETA `38 min > 30 min`). Adding per-dish ETA filtering in `search_restaurants`/`get_menu` plus `preview_order.max_eta` throwing typed `ETA_EXCEEDED` (before creating any `OrderConfirmation`) brought live ETA violations to `0` (`constraintSatisfactionRate: 100%`).

---

## AI Usage Log & Known Limitations

- **AI Usage Log:** Implemented using Gemini models via `@ai-sdk/google` for conversational tool orchestration; all business logic, tests, and architecture were verified locally against PostgreSQL 18 and Vitest.
- **Known Limitations:**
  - `GOOGLE_GENERATIVE_AI_API_KEY` must be supplied in `.env` for live `/api/chat` and `npm run evals` LLM runs.
  - `OPEN_HOURS_MODE` defaults to `flag` (`is_open`) so restaurants remain testable outside `10:00–23:00` IST; set `OPEN_HOURS_MODE=strict` to enforce wall-clock `Asia/Kolkata` operating hours.

---

## Three-Line Project Description (< 600 chars)

Twiggy Genie is an MCP-native AI food-commerce platform integrating a PostgreSQL-backed Express API, a Streamable HTTP MCP server exposing 8 Zod-typed ordering tools, and a Next.js conversational agent powered by Google Gemini. All dietary (veg, jain, eggetarian), allergen, budget, closed-restaurant, and >₹2,000 confirmation rules are enforced deterministically in backend code alongside prompt-injection isolation and Row-Level Security. Orders progress reliably through a durable database worker with live Server-Sent Events tracking.
