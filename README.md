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
- [x] One-command MCP smoke verification (`npm run smoke:mcp`)
- [x] Production deployment blueprint ([render.yaml](render.yaml)), `.dockerignore`, and enhanced `/ready` observability
- [x] External MCP client setup guide ([docs/mcp-clients.md](docs/mcp-clients.md)) for MCP Inspector, Cursor, and Claude Desktop
- [x] Bonus: Hinglish intent normalization & browser Voice ordering (Web Speech API with text fallback)
- [x] Evaluation runner (`evals/run_evals.ts`) & Playwright E2E test suite

---

## Supported Browsers & Deployment Notes

- **Supported Browsers:** Chrome, Edge, Safari, Firefox (Voice input uses Web Speech API where supported and falls back cleanly to text input elsewhere).
- **Deployment URLs:** Configured for local Docker Compose (`http://localhost:3000` web, `http://localhost:4000` API, `http://localhost:4000/mcp` MCP). No remote cloud deployment has been provisioned from this local environment.
- **Evaluation Metrics:** End-to-end live evaluation against `gemini-2.5-flash` and the real `/mcp` server (`npx tsx evals/run_evals.ts --limit=25`) achieved **100% task success (25/25)** with **0 diet, 0 allergen, 0 budget, and 0 closed-restaurant violations**, avg `4.28` MCP tool calls/intent, avg `14,172 ms` latency, `647,386` measured tokens, and `~$0.0996` estimated cost. See [evals/reports/latest.md](evals/reports/latest.md) and [evals/reports/latest.json](evals/reports/latest.json).

---

## AI Usage Log & Known Limitations

- **AI Usage Log:** Implemented using Gemini models via `@ai-sdk/google` for conversational tool orchestration; all business logic, tests, and architecture were verified locally against PostgreSQL 18 and Vitest.
- **Known Limitations:**
  - `GOOGLE_GENERATIVE_AI_API_KEY` must be supplied in `.env` for live `/api/chat` and `npm run evals` LLM runs.
  - `OPEN_HOURS_MODE` defaults to `flag` (`is_open`) so restaurants remain testable outside `10:00–23:00` IST; set `OPEN_HOURS_MODE=strict` to enforce wall-clock `Asia/Kolkata` operating hours.

---

## Three-Line Project Description (< 600 chars)

Twiggy Genie is an MCP-native AI food-commerce platform integrating a PostgreSQL-backed Express API, a Streamable HTTP MCP server exposing 8 Zod-typed ordering tools, and a Next.js conversational agent powered by Google Gemini. All dietary (veg, jain, eggetarian), allergen, budget, closed-restaurant, and >₹2,000 confirmation rules are enforced deterministically in backend code alongside prompt-injection isolation and Row-Level Security. Orders progress reliably through a durable database worker with live Server-Sent Events tracking.
