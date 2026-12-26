import 'dotenv/config';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@twiggy/database';
import { computeDeliveryEtaMinutes, haversineKm } from '@twiggy/domain';
import { createApp } from '../../apps/api/src/app.js';

describe('Per-Dish ETA Filtering & preview_order ETA_EXCEEDED Enforcement', () => {
  const { app, mcpRouter } = createApp();
  let server: http.Server;
  let baseUrl: string;
  const createdUserIds: string[] = [];
  const tempDishIds: string[] = [];
  const tempRestIds: string[] = [];

  beforeAll(async () => {
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await mcpRouter.closeAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (createdUserIds.length > 0) {
      await prisma.orderConfirmation.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.cart.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } });
    }
    if (tempDishIds.length > 0) {
      await prisma.dish.deleteMany({ where: { id: { in: tempDishIds } } });
    }
    if (tempRestIds.length > 0) {
      await prisma.restaurant.deleteMany({ where: { id: { in: tempRestIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('filters individual fast vs slow dishes accurately, enforces 25/30/31 boundaries, rejects ETA_EXCEEDED without confirmation, and passes after swap', async () => {
    // Create deterministic restaurant right at Bengaluru centroid (distance ~ 0 km, travel = 0 min, buffer = 5 min)
    // So ETA = prepMinutes + 5 exactly!
    const restId = `R_ETA_${Date.now()}`;
    const fast25Id = `D_ETA25_${Date.now()}`;
    const exact30Id = `D_ETA30_${Date.now()}`;
    const slow31Id = `D_ETA31_${Date.now()}`;
    tempRestIds.push(restId);
    tempDishIds.push(fast25Id, exact30Id, slow31Id);

    const restLat = 12.9716;
    const restLng = 77.5946;
    const dist = haversineKm({ lat: restLat, lng: restLng }, { lat: restLat, lng: restLng });
    expect(dist).toBe(0);
    expect(computeDeliveryEtaMinutes(20, dist, { deliverySpeedKmh: 25, dispatchBufferMinutes: 5 })).toBe(25);
    expect(computeDeliveryEtaMinutes(25, dist, { deliverySpeedKmh: 25, dispatchBufferMinutes: 5 })).toBe(30);
    expect(computeDeliveryEtaMinutes(26, dist, { deliverySpeedKmh: 25, dispatchBufferMinutes: 5 })).toBe(31);

    await prisma.restaurant.create({
      data: {
        id: restId,
        name: 'ETA Test Kitchen',
        city: 'Bengaluru',
        cuisine: 'South Indian',
        rawDescription: 'Fast kitchen',
        safeDescription: 'Fast kitchen',
        lat: restLat,
        lng: restLng,
        rating: 5.0,
        openHours: '10:00-23:00',
        openStartMinute: 600,
        openEndMinute: 1380,
        crossesMidnight: false,
        isOpen: true,
        priceBand: 1,
        rawPayload: {},
      },
    });

    await prisma.dish.createMany({
      data: [
        {
          id: fast25Id,
          restaurantId: restId,
          name: 'Fast Idli 25',
          vegType: 'veg',
          jainFriendly: true,
          spiceLevel: 3,
          allergens: [],
          allergensVerified: true,
          priceInr: 120,
          prepMinutes: 20, // ETA = 25
          rating: 4.9,
          isAvailable: true,
          rawPayload: {},
        },
        {
          id: exact30Id,
          restaurantId: restId,
          name: 'Exact Dosa 30',
          vegType: 'veg',
          jainFriendly: true,
          spiceLevel: 3,
          allergens: [],
          allergensVerified: true,
          priceInr: 120,
          prepMinutes: 25, // ETA = 30
          rating: 4.8,
          isAvailable: true,
          rawPayload: {},
        },
        {
          id: slow31Id,
          restaurantId: restId,
          name: 'Slow Biryani 31',
          vegType: 'veg',
          jainFriendly: true,
          spiceLevel: 3,
          allergens: [],
          allergensVerified: true,
          priceInr: 120,
          prepMinutes: 26, // ETA = 31
          rating: 4.7,
          isAvailable: true,
          rawPayload: {},
        },
      ],
    });

    const tok = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    const token = tok.body.token as string;
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    const userId = me.body.user.userId as string;
    createdUserIds.push(userId);

    const client = new Client({ name: 'eta-test', version: '1.0.0' }, { capabilities: {} });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);

    try {
      // search_restaurants with max_eta=30 returns ONLY the 2 dishes with ETA <= 30 (never slow31Id!)
      const search = await client.callTool({
        name: 'search_restaurants',
        arguments: { city: 'Bengaluru', query: 'ETA Test Kitchen', max_eta: 30 },
      });
      const restHit = (search.structuredContent as {
        restaurants: Array<{
          id: string;
          matching_dish_count: number;
          sample_matching_dishes: Array<{ id: string; eta_minutes: number }>;
        }>;
      }).restaurants.find((r) => r.id === restId);
      expect(restHit?.matching_dish_count).toBe(2);
      expect(restHit?.sample_matching_dishes.every((d) => d.eta_minutes <= 30)).toBe(true);

      // get_menu with max_eta=30 returns fast25 (25) and exact30 (30), excludes slow31 (31)
      const menu = await client.callTool({
        name: 'get_menu',
        arguments: { restaurant_id: restId, max_eta: 30 },
      });
      const menuDishes = (menu.structuredContent as {
        dishes: Array<{ id: string; eta_minutes: number }>;
      }).dishes;
      expect(menuDishes.map((d) => d.id).sort()).toEqual([exact30Id, fast25Id].sort());

      // Adding slow31 (31 min) + fast25 (25 min) -> cart ETA is 31 -> preview_order MUST reject ETA_EXCEEDED
      await client.callTool({ name: 'add_to_cart', arguments: { action: 'add', dish_id: fast25Id, quantity: 1 } });
      await client.callTool({ name: 'add_to_cart', arguments: { action: 'add', dish_id: slow31Id, quantity: 1 } });

      const confCountBefore = await prisma.orderConfirmation.count({ where: { userId } });
      const badPreview = await client.callTool({
        name: 'preview_order',
        arguments: { max_eta: 30 },
      });
      expect(badPreview.isError).toBe(true);
      const errText = JSON.stringify(badPreview.content);
      expect(errText).toContain('ETA_EXCEEDED');
      expect(errText).toContain('31');
      expect(errText).toContain('30');
      // No confirmation row created for ETA-violating preview!
      const confCountAfter = await prisma.orderConfirmation.count({ where: { userId } });
      expect(confCountAfter).toBe(confCountBefore);

      // Remove slow31, add exact30 -> cart ETA is exactly 30 -> MUST pass!
      await client.callTool({ name: 'add_to_cart', arguments: { action: 'remove', dish_id: slow31Id, quantity: 0 } });
      await client.callTool({ name: 'add_to_cart', arguments: { action: 'add', dish_id: exact30Id, quantity: 1 } });

      const okPreview = await client.callTool({
        name: 'preview_order',
        arguments: { max_eta: 30 },
      });
      expect(okPreview.isError).not.toBe(true);
      expect((okPreview.structuredContent as { eta_minutes: number }).eta_minutes).toBe(30);
    } finally {
      await transport.close();
      await client.close();
    }
  });
});
