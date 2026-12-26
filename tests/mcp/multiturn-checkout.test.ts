import 'dotenv/config';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@twiggy/database';
import { createApp } from '../../apps/api/src/app.js';

describe('Multi-Turn Checkout & Confirmation Matrix (Real MCP Transport)', () => {
  const { app, mcpRouter } = createApp();
  let server: http.Server;
  let baseUrl: string;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await mcpRouter.closeAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  async function mintMcpClient(profile: {
    diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
    allergens: string[];
    city: string;
    budget?: number;
  }) {
    const tok = await request(app).post('/api/eval/token').send(profile);
    const token = tok.body.token as string;
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    createdUserIds.push(me.body.user.userId);
    const client = new Client({ name: 'mt-eval', version: '1.0.0' }, { capabilities: {} });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);
    return {
      userId: me.body.user.userId as string,
      client,
      close: async () => {
        await transport.close();
        await client.close();
      },
    };
  }

  it('executes full multi-turn lifecycle: search -> menu -> add -> modify qty -> replace dish -> preview invalidation -> fresh preview -> confirm -> place -> reject reuse & cross-user', async () => {
    const u1 = await mintMcpClient({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 5000,
    });
    const u2 = await mintMcpClient({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 5000,
    });

    try {
      // Step 1-2: Search and get menu
      const search = await u1.client.callTool({
        name: 'search_restaurants',
        arguments: { city: 'Bengaluru', cuisine: 'South Indian', limit: 5 },
      });
      expect(search.isError).not.toBe(true);

      const menu = await u1.client.callTool({
        name: 'get_menu',
        arguments: { restaurant_id: 'R001', only_eligible: true },
      });
      expect(menu.isError).not.toBe(true);

      // Step 3: Add D0001 (Mysore Masala Dosa, ₹343)
      const add1 = await u1.client.callTool({
        name: 'add_to_cart',
        arguments: { action: 'add', dish_id: 'D0001', quantity: 1 },
      });
      expect(add1.isError).not.toBe(true);

      // Step 4: Preview #1
      const prev1 = await u1.client.callTool({ name: 'preview_order', arguments: {} });
      const conf1 = (prev1.structuredContent as { confirmation_id: string }).confirmation_id;

      // Modify quantity between preview and confirmation -> must invalidate conf1
      await u1.client.callTool({
        name: 'add_to_cart',
        arguments: { action: 'update', dish_id: 'D0001', quantity: 2 },
      });
      const staleAfterQty = await u1.client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: conf1 },
      });
      expect(staleAfterQty.isError).toBe(true);

      // Replace dish (remove D0001, add D0006) -> fresh preview #2
      await u1.client.callTool({
        name: 'add_to_cart',
        arguments: { action: 'remove', dish_id: 'D0001', quantity: 0 },
      });
      await u1.client.callTool({
        name: 'add_to_cart',
        arguments: { action: 'add', dish_id: 'D0006', quantity: 1 },
      });
      const prev2 = await u1.client.callTool({ name: 'preview_order', arguments: {} });
      const conf2 = (prev2.structuredContent as { confirmation_id: string }).confirmation_id;

      // Expired confirmation must be rejected
      await prisma.orderConfirmation.update({
        where: { id: conf2 },
        data: { expiresAt: new Date(Date.now() - 10_000) },
      });
      const expiredRes = await u1.client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: conf2 },
      });
      expect(expiredRes.isError).toBe(true);
      expect(JSON.stringify(expiredRes.content)).toContain('CONFIRMATION_EXPIRED');

      // Fresh preview #3 -> cross-user confirmation attempt must fail
      const prev3 = await u1.client.callTool({ name: 'preview_order', arguments: {} });
      const conf3 = (prev3.structuredContent as { confirmation_id: string }).confirmation_id;

      const crossUser = await u2.client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: conf3 },
      });
      expect(crossUser.isError).toBe(true);
      expect(JSON.stringify(crossUser.content)).toContain('FORBIDDEN');

      // Legitimate place_order consumes conf3 atomically
      const placed = await u1.client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: conf3 },
      });
      expect(placed.isError).not.toBe(true);

      const dbConf = await prisma.orderConfirmation.findUniqueOrThrow({ where: { id: conf3 } });
      expect(dbConf.consumedAt).not.toBeNull();

      // Reused confirmation must fail
      const reuse = await u1.client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: conf3, idempotency_key: 'different-key' },
      });
      expect(reuse.isError).toBe(true);
      expect(JSON.stringify(reuse.content)).toContain('CONFIRMATION_ALREADY_USED');
    } finally {
      await u1.close();
      await u2.close();
    }
  });

  it('enforces high-value >₹2,000 second confirmation and succeeds once explicitly approved', async () => {
    const u = await mintMcpClient({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 10000,
    });
    try {
      await u.client.callTool({
        name: 'add_to_cart',
        arguments: { action: 'add', dish_id: 'D0001', quantity: 7 },
      });
      const prev = await u.client.callTool({ name: 'preview_order', arguments: {} });
      const conf = (prev.structuredContent as { confirmation_id: string; requires_high_value_approval: boolean });
      expect(conf.requires_high_value_approval).toBe(true);

      const denied = await u.client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: conf.confirmation_id },
      });
      expect(denied.isError).toBe(true);
      expect(JSON.stringify(denied.content)).toContain('HIGH_VALUE_CONFIRMATION_REQUIRED');

      const approved = await u.client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: conf.confirmation_id, high_value_confirmed: true },
      });
      expect(approved.isError).not.toBe(true);
      const orderId = (approved.structuredContent as { order_id: string }).order_id;
      const dbOrder = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
      expect(dbOrder.totalInr).toBeGreaterThan(2000);
    } finally {
      await u.close();
    }
  });
});
