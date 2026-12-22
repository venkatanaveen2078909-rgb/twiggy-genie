import 'dotenv/config';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@twiggy/database';
import { createApp } from '../../apps/api/src/app.js';
import { processDueOrderJobs } from '../../apps/api/src/workers/order-simulator.js';

const { app, mcpRouter } = createApp();

describe('Commerce API & Order Lifecycle Integration', () => {
  const createdUserIds: string[] = [];

  afterAll(async () => {
    await mcpRouter.closeAll();
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  beforeAll(async () => {
    const count = await prisma.restaurant.count();
    expect(count).toBe(120);
  });

  it('POST /api/eval/token creates isolated users and returns working JWT', async () => {
    const res1 = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: ['peanuts'], city: 'Hyderabad', budget: 500 });
    expect(res1.status).toBe(200);
    expect(typeof res1.body.token).toBe('string');

    const res2 = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'jain', allergens: [], city: 'Bengaluru', budget: 500 });
    expect(res2.status).toBe(200);
    expect(res2.body.token).not.toBe(res1.body.token);

    const me1 = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${res1.body.token}`);
    expect(me1.status).toBe(200);
    expect(me1.body.user.diet).toBe('veg');
    expect(me1.body.user.allergens).toEqual(['peanut']);
    expect(me1.body.user.city).toBe('Hyderabad');
    createdUserIds.push(me1.body.user.userId);

    const me2 = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${res2.body.token}`);
    createdUserIds.push(me2.body.user.userId);
    expect(me2.body.user.userId).not.toBe(me1.body.user.userId);
  });

  it('supports registration, login, invalid password rejection, and invalid/missing token rejection', async () => {
    const email = `test-${Date.now()}@twiggy.test`;
    const reg = await request(app).post('/api/auth/register').send({
      email,
      password: 'StrongPassword123!',
      name: 'Test User',
      diet: 'eggetarian',
      allergens: ['shellfish'],
      city: 'Bengaluru',
      budget: 800,
    });
    expect(reg.status).toBe(201);
    createdUserIds.push(reg.body.user.userId);

    const badLogin = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'WrongPassword!' });
    expect(badLogin.status).toBe(401);

    const goodLogin = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'StrongPassword123!' });
    expect(goodLogin.status).toBe(200);
    expect(typeof goodLogin.body.token).toBe('string');

    const noAuth = await request(app).get('/api/cart');
    expect(noAuth.status).toBe(401);

    const badToken = await request(app)
      .get('/api/cart')
      .set('Authorization', 'Bearer invalid.jwt.token');
    expect(badToken.status).toBe(401);
  });

  it('preserves duplicate dish names in R001 and enforces diet, allergen, closed-restaurant, and budget guardrails', async () => {
    const tokenRes = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'jain', allergens: ['peanut'], city: 'Bengaluru', budget: 400 });
    const token = tokenRes.body.token as string;
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    createdUserIds.push(me.body.user.userId);

    // R001 menu has both D0003 and D0004 named "Rava Upma"
    const menu = await request(app)
      .get('/api/restaurants/R001/menu')
      .set('Authorization', `Bearer ${token}`);
    expect(menu.status).toBe(200);
    const upmas = menu.body.dishes.filter((d: { name: string }) => d.name === 'Rava Upma');
    expect(upmas.length).toBe(2);

    // D0001 Mysore Masala Dosa is veg but jain_friendly=false -> blocked for Jain user
    const nonJainRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dish_id: 'D0001', quantity: 1 });
    expect(nonJainRes.status).toBe(422);
    expect(nonJainRes.body.error.code).toBe('DIETARY_VIOLATION');

    // D0015 Lemon Rice (Special) is jain_friendly=true but has peanut allergen -> blocked
    const peanutRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dish_id: 'D0015', quantity: 1 });
    expect(peanutRes.status).toBe(422);
    expect(peanutRes.body.error.code).toBe('ALLERGEN_VIOLATION');

    // Closed restaurant R013 -> pick first dish of R013
    const r013Dish = await prisma.dish.findFirstOrThrow({
      where: { restaurantId: 'R013' },
    });
    const closedRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dish_id: r013Dish.id, quantity: 1 });
    expect(closedRes.status).toBe(422);
    expect(closedRes.body.error.code).toBe('RESTAURANT_CLOSED');

    // D0006 Medu Vada (R001, jain_friendly=true, allergens=[], price=343)
    const addOk = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dish_id: 'D0006', quantity: 1 });
    expect(addOk.status).toBe(200);
    // 343 + 30 delivery + 5 platform + 17 gst = 395 <= 400 budget
    expect(addOk.body.cart.total_inr).toBe(395);

    // Explicit lower budget (350) triggers BUDGET_EXCEEDED in preview
    const previewOverBudget = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ explicit_budget_inr: 350 });
    expect(previewOverBudget.status).toBe(422);
    expect(previewOverBudget.body.error.code).toBe('BUDGET_EXCEEDED');
  });

  it('enforces confirmation invalidation, high-value >2000 approval, concurrency, idempotency, worker progression & cancellation', async () => {
    const tokenRes = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 10000 });
    const token = tokenRes.body.token as string;
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    createdUserIds.push(me.body.user.userId);

    // Add 7x D0001 (7 * 343 = 2401 > 2000)
    const addRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dish_id: 'D0001', quantity: 7 });
    expect(addRes.status).toBe(200);
    expect(addRes.body.cart.requires_high_value_approval).toBe(true);

    const prev1 = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(prev1.status).toBe(200);
    const conf1 = prev1.body.preview.confirmation_id as string;
    expect(prev1.body.preview.requires_high_value_approval).toBe(true);
    expect(prev1.body.preview.high_value_approved).toBe(false);

    // Attempting to place without high_value_confirmed=true must fail (428)
    const bypassHighValue = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmation_id: conf1 });
    expect(bypassHighValue.status).toBe(428);
    expect(bypassHighValue.body.error.code).toBe('HIGH_VALUE_CONFIRMATION_REQUIRED');

    // Modifying cart invalidates conf1
    await request(app)
      .patch('/api/cart/items/D0001')
      .set('Authorization', `Bearer ${token}`)
      .send({ quantity: 1 });

    const useInvalidated = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmation_id: conf1 });
    expect(useInvalidated.status).toBe(409);

    // Create valid preview for qty 1
    const prev2 = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(prev2.status).toBe(200);
    const conf2 = prev2.body.preview.confirmation_id as string;

    // Concurrent place_order attempts with different idempotency keys: only 1 succeeds!
    const [pA, pB] = await Promise.all([
      request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${token}`)
        .send({ confirmation_id: conf2, idempotency_key: 'race-a' }),
      request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${token}`)
        .send({ confirmation_id: conf2, idempotency_key: 'race-b' }),
    ]);
    const statuses = [pA.status, pB.status].sort();
    expect(statuses).toEqual([201, 409]);

    const winner = pA.status === 201 ? pA.body.order : pB.body.order;
    const winnerKey = pA.status === 201 ? 'race-a' : 'race-b';

    // Idempotent replay returns same order with 200
    const replay = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmation_id: conf2, idempotency_key: winnerKey });
    expect(replay.status).toBe(200);
    expect(replay.body.order.order_id).toBe(winner.order_id);
    expect(replay.body.order.idempotent_replay).toBe(true);

    // Advance background worker through PLACED -> ACCEPTED -> PREPARING
    await processDueOrderJobs('test-worker', new Date(Date.now() + 60_000));
    let tracked = await request(app)
      .get(`/api/orders/${winner.order_id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(tracked.body.order.status).toBe('ACCEPTED');

    await processDueOrderJobs('test-worker', new Date(Date.now() + 120_000));
    tracked = await request(app)
      .get(`/api/orders/${winner.order_id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(tracked.body.order.status).toBe('PREPARING');

    // Cancellation in PREPARING must be rejected
    const cancelDenied = await request(app)
      .post(`/api/orders/${winner.order_id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Too slow' });
    expect(cancelDenied.status).toBe(422);
    expect(cancelDenied.body.error.code).toBe('CANCELLATION_NOT_ALLOWED');

    // Advance to OUT_FOR_DELIVERY -> DELIVERED
    await processDueOrderJobs('test-worker', new Date(Date.now() + 180_000));
    await processDueOrderJobs('test-worker', new Date(Date.now() + 240_000));
    tracked = await request(app)
      .get(`/api/orders/${winner.order_id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(tracked.body.order.status).toBe('DELIVERED');
    expect(tracked.body.order.timeline.length).toBe(5);
  });
});
