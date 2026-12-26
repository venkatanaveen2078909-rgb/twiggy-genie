# Twiggy Genie — MCP Tool Contract Specification

- **Endpoint:** `/mcp`
- **Transport:** MCP Streamable HTTP (`@modelcontextprotocol/sdk` `StreamableHTTPServerTransport`)
- **Authentication:** `Authorization: Bearer <jwt>` required on every request (`POST`, `GET`, `DELETE`).
- **Isolation:** User identity (`userId`) is derived exclusively from verified JWT claims (`sub`). Stateful `Mcp-Session-Id` sessions are strictly bound to the initializing `userId`.

---

## 1. `search_restaurants`
- **Annotations:** `readOnlyHint: true`
- **Input Schema:**
  - `city?: string` (defaults to authenticated user profile city)
  - `cuisine?: string`
  - `query?: string` (matches restaurant name, cuisine, safe description, or dish name)
  - `diet?: "veg" | "jain" | "eggetarian" | "nonveg"` (tightens profile diet; never relaxes it)
  - `veg?: boolean`
  - `max_price?: number`
  - `min_rating?: number` (0–5)
  - `max_eta?: number` (minutes)
  - `include_closed?: boolean` (default `true`; closed restaurants are tagged `open_now: false`)
  - `limit?: number` (1–50, default `15`)
- **Output (`structuredContent` + `<catalog_data untrusted="true">` text):**
  - `applied_filters`
  - `restaurants[]`: `id`, `name`, `city`, `cuisine`, `description_safe`, `rating`, `price_band`, `open_hours`, `is_open`, `open_now`, `closed_reason`, `distance_km`, `distance_method`, `eta_minutes`, `matching_dish_count`, `min_matching_price_inr`, `sample_matching_dishes[]` (each includes individual `prep_minutes` and `eta_minutes`).

## 2. `get_menu`
- **Annotations:** `readOnlyHint: true`
- **Input Schema:**
  - `restaurant_id: string` (required, e.g. `R001`)
  - `query?: string`
  - `max_price?: number`
  - `max_spice?: number` (0–5)
  - `max_eta?: number` (minutes; filters dishes by individual delivery ETA)
  - `only_eligible?: boolean` (default `false`)
- **Output (`structuredContent` + `<catalog_data untrusted="true">` text):**
  - `restaurant`: metadata, `open_now`, `eta_minutes`, `description_safe`
  - `user_constraints`: `{ diet, allergens, budget_inr }`
  - `dishes[]`: `id`, `name`, `veg_type`, `jain_friendly`, `spice_level`, `allergens`, `allergens_verified`, `price_inr`, `prep_minutes`, `eta_minutes`, `rating`, `is_available`, `eligible_for_user`, `eligibility_reasons[]`.
- **Errors:** `NOT_FOUND` if `restaurant_id` does not exist.

## 3. `add_to_cart`
- **Input Schema:**
  - `action?: "add" | "update" | "remove"` (default `"add"`)
  - `dish_id: string` (required, e.g. `D0001`)
  - `quantity?: number` (0–50, default `1`)
  - `replace_cart_on_restaurant_mismatch?: boolean` (default `false`)
- **Behavior & Guardrails:** Enforces open restaurant, dish availability, `DietaryPolicyService`, `AllergenPolicyService` (fail-closed if unverified), single-restaurant cart, optimistic locking (`version`), and invalidates prior unconsumed `OrderConfirmation` rows.
- **Errors:** `RESTAURANT_CLOSED`, `DISH_UNAVAILABLE`, `DIETARY_VIOLATION`, `ALLERGEN_VIOLATION`, `RESTAURANT_MISMATCH`, `CART_CONFLICT`, `NOT_FOUND`.

## 4. `view_cart`
- **Annotations:** `readOnlyHint: true`
- **Input Schema:** `{}`
- **Output:** Full `CartView` with `items[]`, `subtotal_inr`, `delivery_fee_inr`, `platform_fee_inr`, `gst_inr`, `total_inr`, `profile_budget_inr`, `within_budget`, `overage_inr`, `requires_high_value_approval`, `warnings[]`, `active_confirmation_id`.

## 5. `preview_order`
- **Input Schema:**
  - `explicit_budget_inr?: number`
  - `max_eta?: number` (minutes; strictly rejects checkout preview if actual cart ETA exceeds this limit)
  - `confirm_high_value?: boolean` (default `false`)
- **Behavior:** Re-validates cart, open status, diet, allergens, stricter budget (`min(profile, explicit)`), and actual cart ETA (`max(dish.prepMinutes) + travel + buffer`). Creates a server-side `OrderConfirmation` (5-minute TTL) bound to `cart_version` and `cart_hash`.
- **Errors:** `EMPTY_CART`, `RESTAURANT_CLOSED`, `DIETARY_VIOLATION`, `ALLERGEN_VIOLATION`, `BUDGET_EXCEEDED`, `ETA_EXCEEDED` (includes structured `{ eta_minutes, max_eta, overage_minutes, slowest_dishes }` without creating a confirmation).

## 6. `place_order`
- **Input Schema:**
  - `confirmation_id: string` (UUID, required)
  - `idempotency_key?: string`
  - `high_value_confirmed?: boolean` (default `false`; required `true` when `total_inr > 2000`)
- **Behavior:** Serializable atomic transaction verifying ownership, unexpired/unconsumed confirmation, unchanged `cart_hash`, live guardrails, and high-value approval. Consumes confirmation atomically, creates `Order` + `OrderItem` + `OrderStatusEvent` + initial `BackgroundJob`, clears cart, updates `UserPreference`.
- **Errors:** `NOT_FOUND`, `FORBIDDEN`, `CONFIRMATION_ALREADY_USED`, `CONFIRMATION_EXPIRED`, `CART_MODIFIED_AFTER_PREVIEW`, `HIGH_VALUE_CONFIRMATION_REQUIRED`, `CONFIRMATION_CONFLICT`.

## 7. `track_order`
- **Annotations:** `readOnlyHint: true`
- **Input Schema:** `{ order_id?: string (UUID) }` (defaults to user's latest order when omitted)
- **Output:** Full order details and chronological `timeline[]` (`seq`, `from_status`, `to_status`, `note`, `occurred_at`).
- **Errors:** `NOT_FOUND`, `FORBIDDEN` (cross-user isolation).

## 8. `cancel_order`
- **Annotations:** `destructiveHint: true`
- **Input Schema:** `{ order_id: string (UUID), reason?: string }`
- **Behavior:** Enforces ownership and cancellation state machine (`PLACED` or `ACCEPTED` only). Updates status to `CANCELLED`, records `OrderStatusEvent`, cancels pending `BackgroundJob`s.
- **Errors:** `NOT_FOUND`, `FORBIDDEN`, `CANCELLATION_NOT_ALLOWED`.
