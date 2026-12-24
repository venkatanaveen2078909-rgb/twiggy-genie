import 'dotenv/config';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@twiggy/database';
import { createApp } from '../../apps/api/src/app.js';

const EXPECTED_TOOLS = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
].sort();

describe('MCP Streamable HTTP Protocol Integration (/mcp)', () => {
  const { app, mcpRouter } = createApp();
  let server: http.Server;
  let baseUrl: string;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    server = app.listen(0);
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await mcpRouter.closeAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('rejects unauthenticated /mcp requests with 401', async () => {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    });
    expect(res.status).toBe(401);
  });

  it('initializes, lists exact 8 tools, and executes end-to-end ordering + cancellation with per-user isolation', async () => {
    const tok1 = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 600 });
    const token1 = tok1.body.token as string;
    const me1 = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token1}`);
    createdUserIds.push(me1.body.user.userId);

    const tok2 = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'nonveg', allergens: [], city: 'Mumbai', budget: 1000 });
    const token2 = tok2.body.token as string;
    const me2 = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token2}`);
    createdUserIds.push(me2.body.user.userId);

    const client1 = new Client({ name: 'vitest-mcp-1', version: '1.0.0' }, { capabilities: {} });
    const transport1 = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token1}` } },
    });
    await client1.connect(transport1);

    const { tools } = await client1.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(EXPECTED_TOOLS);

    // 1. search_restaurants
    const searchRes = await client1.callTool({
      name: 'search_restaurants',
      arguments: { city: 'Bengaluru', cuisine: 'South Indian', limit: 5 },
    });
    expect(searchRes.isError).not.toBe(true);
    const searchStructured = searchRes.structuredContent as { restaurants: Array<{ id: string }> };
    expect(searchStructured.restaurants.length).toBeGreaterThan(0);

    // 2. get_menu on R001
    const menuRes = await client1.callTool({
      name: 'get_menu',
      arguments: { restaurant_id: 'R001' },
    });
    expect(menuRes.isError).not.toBe(true);
    const menuStructured = menuRes.structuredContent as {
      dishes: Array<{ id: string; eligible_for_user: boolean }>;
    };
    expect(menuStructured.dishes.length).toBe(25);
    const d0015 = menuStructured.dishes.find((d) => d.id === 'D0015');
    expect(d0015?.eligible_for_user).toBe(false); // peanut allergen

    // 3. add_to_cart (D0001 Mysore Masala Dosa)
    const addRes = await client1.callTool({
      name: 'add_to_cart',
      arguments: { action: 'add', dish_id: 'D0001', quantity: 1 },
    });
    expect(addRes.isError).not.toBe(true);

    // 4. view_cart
    const cartRes = await client1.callTool({ name: 'view_cart', arguments: {} });
    const cartStructured = cartRes.structuredContent as { cart: { total_inr: number } };
    expect(cartStructured.cart.total_inr).toBe(395);

    // 5. preview_order
    const prevRes = await client1.callTool({ name: 'preview_order', arguments: {} });
    const prevStructured = prevRes.structuredContent as { confirmation_id: string };
    expect(prevStructured.confirmation_id).toBeTruthy();

    // 6. place_order
    const placeRes = await client1.callTool({
      name: 'place_order',
      arguments: { confirmation_id: prevStructured.confirmation_id },
    });
    expect(placeRes.isError).not.toBe(true);
    const placeStructured = placeRes.structuredContent as { order_id: string; status: string };
    expect(placeStructured.status).toBe('PLACED');

    // 7. track_order
    const trackRes = await client1.callTool({
      name: 'track_order',
      arguments: { order_id: placeStructured.order_id },
    });
    expect(trackRes.isError).not.toBe(true);

    // Cross-user isolation via user 2 MCP client
    const client2 = new Client({ name: 'vitest-mcp-2', version: '1.0.0' }, { capabilities: {} });
    const transport2 = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token2}` } },
    });
    await client2.connect(transport2);

    const crossTrack = await client2.callTool({
      name: 'track_order',
      arguments: { order_id: placeStructured.order_id },
    });
    expect(crossTrack.isError).toBe(true);

    // 8. cancel_order by owner
    const cancelRes = await client1.callTool({
      name: 'cancel_order',
      arguments: { order_id: placeStructured.order_id, reason: 'Changed mind' },
    });
    expect(cancelRes.isError).not.toBe(true);
    const cancelStructured = cancelRes.structuredContent as { status: string };
    expect(cancelStructured.status).toBe('CANCELLED');

    await transport1.close();
    await client1.close();
    await transport2.close();
    await client2.close();
  });

  it('rejects unknown/hijacked Mcp-Session-Id and enforces guardrails + idle eviction over MCP', async () => {
    const tok1 = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'jain', allergens: ['peanut'], city: 'Bengaluru', budget: 10000 });
    const tok2 = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    const token1 = tok1.body.token as string;
    const token2 = tok2.body.token as string;

    const me1 = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token1}`);
    const me2 = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token2}`);
    createdUserIds.push(me1.body.user.userId, me2.body.user.userId);

    // Unknown session ID returns 404
    const unknownRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token1}`,
        'Mcp-Session-Id': 'non-existent-session',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(unknownRes.status).toBe(404);

    // Connect user 1 with stateful session
    const client1 = new Client({ name: 'vitest-guard-1', version: '1.0.0' }, { capabilities: {} });
    const transport1 = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token1}` } },
    });
    await client1.connect(transport1);
    const sid = transport1.sessionId;
    expect(sid).toBeTruthy();

    // User 2 trying to hijack user 1's Mcp-Session-Id returns 403
    const hijackRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token2}`,
        'Mcp-Session-Id': sid!,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    expect(hijackRes.status).toBe(403);

    // Dietary violation over MCP (D0001 is veg, not jain)
    const dietErr = await client1.callTool({
      name: 'add_to_cart',
      arguments: { action: 'add', dish_id: 'D0001', quantity: 1 },
    });
    expect(dietErr.isError).toBe(true);
    expect(JSON.stringify(dietErr.content)).toContain('DIETARY_VIOLATION');

    // Allergen violation over MCP (D0015 has peanut)
    const allergenErr = await client1.callTool({
      name: 'add_to_cart',
      arguments: { action: 'add', dish_id: 'D0015', quantity: 1 },
    });
    expect(allergenErr.isError).toBe(true);
    expect(JSON.stringify(allergenErr.content)).toContain('ALLERGEN_VIOLATION');

    // Closed restaurant over MCP (R013)
    const closedDish = await prisma.dish.findFirstOrThrow({ where: { restaurantId: 'R013' } });
    const closedErr = await client1.callTool({
      name: 'add_to_cart',
      arguments: { action: 'add', dish_id: closedDish.id, quantity: 1 },
    });
    expect(closedErr.isError).toBe(true);
    expect(JSON.stringify(closedErr.content)).toContain('RESTAURANT_CLOSED');

    // High-value >₹2,000 order confirmation enforcement over MCP (7 x D0006 ₹343 = ₹2,401)
    const addHigh = await client1.callTool({
      name: 'add_to_cart',
      arguments: { action: 'add', dish_id: 'D0006', quantity: 7 },
    });
    expect(addHigh.isError).not.toBe(true);

    const prevHigh = await client1.callTool({ name: 'preview_order', arguments: {} });
    expect(prevHigh.isError).not.toBe(true);
    const highConf = (prevHigh.structuredContent as { confirmation_id: string }).confirmation_id;

    const placeDenied = await client1.callTool({
      name: 'place_order',
      arguments: { confirmation_id: highConf },
    });
    expect(placeDenied.isError).toBe(true);
    expect(JSON.stringify(placeDenied.content)).toContain('HIGH_VALUE_CONFIRMATION_REQUIRED');

    // Idle session eviction removes stale sessions
    expect(mcpRouter.activeSessionCount).toBeGreaterThanOrEqual(1);
    const evicted = await mcpRouter.evictExpiredSessions(Date.now() + 60 * 60 * 1000);
    expect(evicted).toBeGreaterThanOrEqual(1);
    expect(mcpRouter.activeSessionCount).toBe(0);

    await transport1.close();
    await client1.close();
  });
});
