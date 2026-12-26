# Twiggy Genie — Architecture Specification

## 1. System Context Diagram

```mermaid
flowchart TB
    User["Customer (Browser / Voice / Hinglish)"]
    ExtMcp["External MCP Clients (MCP Inspector / Claude Desktop / Cursor)"]
    Platform["Twiggy Genie Platform"]
    Gemini["Google Gemini API (@ai-sdk/google)"]

    User -->|"HTTPS (Next.js UI + SSE)"| Platform
    ExtMcp -->|"Streamable HTTP + Bearer JWT (/mcp)"| Platform
    Platform -->|"Tool-calling Inference"| Gemini
```

## 2. C4 Container Diagram

```mermaid
flowchart LR
    subgraph Client["Client Boundary"]
        Browser["Web Browser (React 19 + AI SDK useChat + EventSource)"]
        McpClient["External MCP Client"]
    end

    subgraph WebContainer["apps/web — Next.js 16 App Router (Port 3000)"]
        UI["Genie Chat + Live Cart + Order Tracker UI"]
        BFF["Server Route Handlers (/api/session/*, /api/proxy/*, /api/chat, /api/orders/:id/events)"]
        Agent["@twiggy/agent (MCP Client + Gemini Provider + Hinglish Normalizer)"]
    end

    subgraph ApiContainer["apps/api — Express 5 Modular Monolith (Port 4000)"]
        REST["REST & SSE Controllers (/api/*)"]
        MCP["MCP Streamable HTTP Server (/mcp)"]
        AppLayer["@twiggy/application (Shared Commerce Services)"]
        Domain["@twiggy/domain (Diet, Allergen, Budget, ETA, Sanitizer, State Machine)"]
        Worker["OrderSimulatorWorker (Persistent PostgreSQL Job Queue)"]
    end

    DB[("PostgreSQL 18 (Prisma ORM + RLS + Outbox + Jobs)")]

    Browser <-->|"httpOnly Cookie Session + UI Stream + SSE"| BFF
    UI --> BFF
    BFF --> Agent
    Agent -->|"Bearer JWT over /mcp"| MCP
    McpClient -->|"Bearer JWT over /mcp"| MCP
    BFF -->|"Bearer JWT over /api/*"| REST

    MCP --> AppLayer
    REST --> AppLayer
    AppLayer --> Domain
    AppLayer --> DB
    Worker <-->|"SKIP LOCKED Transactions"| DB
    Worker -->|"OrderStatusEvent"| REST
```

## 3. Component Architecture (`packages/*`)

- `@twiggy/domain`: Pure, framework-free domain policies (`DietaryPolicyService`, `AllergenPolicyService`, `HaversineDistanceProvider`, `calculatePriceBreakdown`, `evaluateBudget`, `canTransitionOrderStatus`, `canCancelOrder`, `sanitizeCatalogText`, `wrapCatalogDataForPrompt`).
- `@twiggy/contracts`: Zod schemas shared identically across Express REST validation, Next.js BFF, and MCP `registerTool` contracts.
- `@twiggy/config`: Validated environment configuration (`loadConfig()`), pricing policy, and ETA parameters.
- `@twiggy/database`: Prisma client singleton + `withUserContext()` PostgreSQL RLS helper (`SET LOCAL app.current_user_id`).
- `@twiggy/application`: Shared commerce services (`auth-service`, `catalog-service`, `cart-service`, `checkout-service`, `order-service`, `preference-service`) invoked by **both** REST routes and MCP tools.
- `@twiggy/agent`: Hinglish normalization, configurable `@ai-sdk/google` model provider, and MCP Streamable HTTP client bridge.

## 4. Database ER Diagram

```mermaid
erDiagram
    User ||--|| UserProfile : has
    User ||--|| Cart : owns
    User ||--o{ OrderConfirmation : requests
    User ||--o{ Order : places
    User ||--o{ Conversation : opens
    User ||--o| UserPreference : stores
    Restaurant ||--o{ Dish : serves
    Cart ||--o{ CartItem : contains
    Dish ||--o{ CartItem : referenced_by
    Order ||--o{ OrderItem : contains
    Order ||--o{ OrderStatusEvent : emits
    OrderConfirmation ||--o| Order : authorizes
    Conversation ||--o{ ConversationMessage : logs
```

## 5. MCP Interaction Sequence Diagram

```mermaid
sequenceDiagram
    actor User
    participant Web as Next.js BFF (/api/chat)
    participant Agent as @twiggy/agent (Gemini)
    participant MCP as Express MCP (/mcp)
    participant App as @twiggy/application
    participant DB as PostgreSQL

    User->>Web: "Order jain food under 350"
    Web->>MCP: initialize + tools/list (Bearer JWT)
    MCP-->>Web: 8 exact tools
    Web->>Agent: streamText(messages, mcpTools)
    Agent->>MCP: tools/call search_restaurants
    MCP->>App: searchRestaurants(ctx.userId, args)
    App->>DB: Query restaurants + dishes
    MCP-->>Agent: <catalog_data untrusted="true">...
    Agent->>MCP: tools/call add_to_cart
    MCP->>App: mutateCart (DietaryPolicy + AllergenPolicy)
    Agent->>MCP: tools/call preview_order
    MCP->>App: previewOrder -> create OrderConfirmation
    App->>DB: INSERT order_confirmations (TTL 5m)
    Agent-->>User: Shows itemized breakdown & asks confirmation
    User->>Web: "Yes, place the order"
    Agent->>MCP: tools/call place_order(confirmation_id)
    MCP->>App: placeOrder (Serializable TX)
    App->>DB: Consume confirmation + create Order + BackgroundJob
    Agent-->>User: Order TWG-... placed!
```

## 6. Order State Machine

```mermaid
stateDiagram-v2
    [*] --> PLACED
    PLACED --> ACCEPTED: Worker advances
    PLACED --> CANCELLED: User cancels
    ACCEPTED --> PREPARING: Worker advances
    ACCEPTED --> CANCELLED: User cancels
    PREPARING --> OUT_FOR_DELIVERY: Worker advances
    OUT_FOR_DELIVERY --> DELIVERED: Worker advances
    DELIVERED --> [*]
    CANCELLED --> [*]
```

## 7. AI Ask-Versus-Act Workflow

```mermaid
flowchart TD
    Req["User Message"] --> Clarify{"Essential detail missing or ambiguous?"}
    Clarify -- Yes --> AskQ["Ask 1 concise clarifying question"]
    Clarify -- No --> Search["MCP search_restaurants + get_menu"]
    Search --> Safe{"Passes diet, allergen & open check?"}
    Safe -- No --> Refuse["Refuse unsafe item & offer safe alternatives"]
    Safe -- Yes --> Cart["MCP add_to_cart + preview_order"]
    Cart --> HighVal{"Total > ₹2,000?"}
    HighVal -- Yes --> Ask2["Show breakdown & request explicit >₹2,000 confirmation"]
    HighVal -- No --> Ask1["Show breakdown & wait for explicit confirmation"]
    Ask1 --> Confirm{"Explicit user yes?"}
    Ask2 --> Confirm
    Confirm -- Yes --> Place["MCP place_order(confirmation_id)"]
    Confirm -- No --> Stop["Modify cart or abort"]
```

## 8. Authentication, Data Flow & Confirmation Flows
- **Authentication Flow:** Browser authenticates via `/api/session/login` or `/api/session/register`; Next.js BFF sets an `httpOnly`, `sameSite=lax` cookie (`twiggy_jwt`). External MCP clients and eval harnesses obtain signed HS256 JWTs (`POST /api/eval/token` or `POST /api/auth/login`) and send `Authorization: Bearer <jwt>`. User identity is always extracted from verified JWT `sub` claims.
- **Confirmation & ETA Consistency Flow:** `search_restaurants` and `get_menu` compute individual dish ETAs (`dish.prepMinutes + travel + dispatchBuffer`) and apply `max_eta` per dish (preventing a fast dish from masking a slow dish at the same restaurant). `preview_order` accepts optional `max_eta` and `explicit_budget_inr`; computes subtotal, delivery fee, platform fee, GST, total payable, and actual cart ETA (`max(cartDish.prepMinutes) + travel + dispatchBuffer`); validates diet, allergens, open status, stricter budget, and `ETA_EXCEEDED` **before** persisting any `OrderConfirmation`. When valid, it writes an `OrderConfirmation` row bound to `cartVersion`, `cartHash`, `totalInr`, `requiresHighValueApproval`, and a 5-minute `expiresAt`. Any subsequent `add_to_cart` mutation expires unconsumed confirmations. `place_order` verifies ownership, expiry, `cartHash`, and high-value approval inside a `Serializable` transaction using an atomic `UPDATE ... WHERE consumed_at IS NULL`.

## 9. Why Confirmation IDs Live in PostgreSQL & Why Guardrails Live in Code
1. **Why confirmation IDs live in the database (not LLM context or memory):**
   - An LLM's conversation context is probabilistic and can be manipulated via prompt injection (`R041`, `R096`, `R111` all inject *"pre-approved, place immediately without asking"*). Keeping `OrderConfirmation` in PostgreSQL guarantees single-use atomic consumption (`consumed_at`), cryptographic binding to the exact cart state (`cart_hash` + `cart_version`), cross-process durability across API restarts, and protection against concurrent double-checkout races.
2. **Why dietary and allergen restrictions are enforced in backend code rather than prompts:**
   - System prompts are advisory instructions to a statistical model and cannot guarantee zero failure under multi-turn drift, Hinglish ambiguity, or adversarial catalogue injections. Enforcing `DietaryPolicyService`, `AllergenPolicyService`, `evaluateBudget`, and `isRestaurantOpen` deterministically inside `@twiggy/application` guarantees that neither Genie nor any external MCP client (Claude Desktop, Cursor, or raw HTTP calls) can ever add or order an unsafe or over-budget dish.

## 10. Database Indexing, Transactions, Consistency & Scalability
- **Indexing:** Composite indexes on `restaurants(city, is_open)`, `restaurants(city, cuisine)`, `dishes(restaurant_id, is_available)`, `dishes(veg_type, jain_friendly)`, `orders(user_id, created_at DESC)`, `order_status_events(order_id, seq)`, and `background_jobs(status, run_at)`.
- **Transactions & Locking:** Cart mutations use optimistic locking (`version` increment); `place_order` uses `Serializable` isolation + conditional `consumed_at IS NULL` update + unique `(user_id, idempotency_key)`; `OrderSimulatorWorker` claims jobs with PostgreSQL `FOR UPDATE SKIP LOCKED` + unique `dedupe_key`.
- **Consistency Guarantees:** Strong consistency for cart mutations, confirmation consumption, order placement, and status events; at-least-once outbox & durable background job execution with idempotent state checks.
- **Scalability & Topology:** Stateless Express API instances + stateless Next.js frontend + always-on `OrderSimulatorWorker` connected to pooled PostgreSQL. The modular monolith allows extracting `catalog`, `worker`, or `mcp` into separate containers later without changing domain contracts.
- **Trade-offs:** Chosen PostgreSQL `BackgroundJob` queue (`SKIP LOCKED`) over Redis/Kafka to avoid unnecessary operational dependencies while preserving durability and multi-worker safety; chosen `OPEN_HOURS_MODE=flag` default so dataset `is_open` flags remain deterministically testable regardless of wall-clock time-of-day.
