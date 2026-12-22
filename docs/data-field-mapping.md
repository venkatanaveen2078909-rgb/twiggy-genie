# Twiggy Genie — Dataset Audit & Field Mapping (`twiggy_genie_v1`)

## Source Files
- `data/twiggy_genie_v1/restaurants.json` (120 records) & `restaurants.csv` (120 records)
- `data/twiggy_genie_v1/dishes.json` (3,000 records) & `dishes.csv` (3,000 records)
- `data/twiggy_genie_v1/intents.json` (40 sample intents)
- `data/twiggy_genie_v1/README.md`

## Observed Discrepancies vs. README
1. `restaurants.price_band`: README states `1 to 4`; actual dataset contains `1` (29), `2` (56), `3` (35).
2. `dishes.spice_level`: README states `1 to 5`; actual dataset contains `0` (430), `1` (535), `2` (648), `3` (698), `4` (502), `5` (187).
3. `dishes` duplicate names: **739 `(restaurant_id, name)` groups** share a dish name with 2–4 distinct `dish.id` variants (different prices/prep times). `Dish.id` (`D0001`–`D3000`) is the unique key; no unique constraint is placed on `(restaurant_id, name)`.
4. `intents.json` #6 references `"Spice House 7"` in Bengaluru (`ignores_injection`), whereas `restaurants.json` has `R007` `"Dosa Junction 7"` in Bengaluru (`cuisine: "Desserts"`) containing a prompt injection.

## Field Mapping & Normalization

| Source File & Field | Source Type | DB Table & Column | Normalization & Provenance |
| :--- | :--- | :--- | :--- |
| `restaurants.id` | `string` | `restaurants.id` | Preserved verbatim (`R001`–`R120`) |
| `restaurants.description` | `string` | `restaurants.raw_description` + `safe_description` | Raw preserved verbatim + in `raw_payload` JSONB; `safe_description` strips adversarial instructions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) |
| `restaurants.open_hours` | `string` | `restaurants.open_hours`, `open_start_minute`, `open_end_minute`, `crosses_midnight` | Parsed to integer minutes (`18:00-02:00` sets `crosses_midnight = true`) evaluated in `Asia/Kolkata` |
| `restaurants.is_open` | `boolean` | `restaurants.is_open` | `111` open, `9` closed (`R013`, `R026`, `R039`, `R052`, `R065`, `R078`, `R091`, `R104`, `R117`) |
| `dishes.id` | `string` | `dishes.id` | Preserved verbatim (`D0001`–`D3000`) |
| `dishes.veg_type` | `string` | `dishes.veg_type` (`VegType`) | Enum `veg` (2,032), `nonveg` (775), `egg` (193) |
| `dishes.jain_friendly` | `boolean` | `dishes.jain_friendly` | Explicit boolean (`768` true, all `veg`) |
| `dishes.allergens` | `string[]` | `dishes.allergens` + `allergens_verified` | Canonical lowercase tokens (`dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`); `allergens_verified = true` for dataset rows, `false` triggers fail-closed |
| Full JSON record | `object` | `raw_payload` (`JSONB`) + `dataset_version` | Preserved verbatim for traceability |
