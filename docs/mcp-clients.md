# Connecting External MCP Clients to Twiggy Genie

Twiggy Genie exposes an authenticated **Streamable HTTP** MCP server at `/mcp` (`http://localhost:4000/mcp` locally).

## 1. Obtain a Bearer JWT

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

Copy the returned `token` value. All MCP tool calls derive user identity strictly from this verified token.

## 2. MCP Inspector

1. Run: `npx @modelcontextprotocol/inspector`
2. Set **Transport Type** to `Streamable HTTP`.
3. Set **URL** to `http://localhost:4000/mcp`.
4. Add custom header:
   - **Name:** `Authorization`
   - **Value:** `Bearer <YOUR_JWT>`
5. Click **Connect**, then **List Tools** to verify all 8 tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

## 3. Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://localhost:4000/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_JWT>"
      }
    }
  }
}
```

## 4. Claude Desktop (via `mcp-remote`)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://localhost:4000/mcp",
        "--header",
        "Authorization: Bearer <YOUR_JWT>"
      ]
    }
  }
}
```

## 5. Session Isolation & Idle Expiration
- Stateful sessions initialized via `initialize` return `Mcp-Session-Id` and are bound exclusively to the initializing `userId`.
- Passing another user's `Mcp-Session-Id` returns HTTP `403`.
- Passing an unknown or expired `Mcp-Session-Id` returns HTTP `404`.
- Idle sessions are automatically evicted after 30 minutes.
