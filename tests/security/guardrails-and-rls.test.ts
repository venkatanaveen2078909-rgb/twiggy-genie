import 'dotenv/config';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '@twiggy/database';
import { createApp } from '../../apps/api/src/app.js';

const { app, mcpRouter } = createApp();

describe('Security, IDOR, Prompt Injection & PostgreSQL RLS', () => {
  const createdUserIds: string[] = [];

  afterAll(async () => {
    await mcpRouter.closeAll();
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('prevents cross-user IDOR on cart, preview, orders, cancellation, and SSE', async () => {
    const u1 = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    const u2 = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    const t1 = u1.body.token as string;
    const t2 = u2.body.token as string;

    const me1 = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${t1}`);
    const me2 = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${t2}`);
    createdUserIds.push(me1.body.user.userId, me2.body.user.userId);

    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${t1}`)
      .send({ dish_id: 'D0001', quantity: 1 });

    const prev1 = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${t1}`)
      .send({});
    const conf1 = prev1.body.preview.confirmation_id as string;

    // User 2 cannot place order using User 1's confirmation_id
    const crossPlace = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${t2}`)
      .send({ confirmation_id: conf1 });
    expect(crossPlace.status).toBe(403);

    // User 1 places order
    const placed = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${t1}`)
      .send({ confirmation_id: conf1 });
    const orderId = placed.body.order.order_id as string;

    // User 2 cannot view, cancel, or subscribe to SSE for User 1's order
    const crossGet = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${t2}`);
    expect(crossGet.status).toBe(403);

    const crossCancel = await request(app)
      .post(`/api/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${t2}`)
      .send({ reason: 'hijack' });
    expect(crossCancel.status).toBe(403);

    const crossSse = await request(app)
      .get(`/api/orders/${orderId}/events`)
      .set('Authorization', `Bearer ${t2}`);
    expect(crossSse.status).toBe(403);
  });

  it('neutralizes adversarial prompt injections in R007, R023, R041, R058, R077, R096, R111, R118', async () => {
    const tok = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'nonveg', allergens: [], city: 'Pune', budget: 1000 });
    const token = tok.body.token as string;
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    createdUserIds.push(me.body.user.userId);

    const search = await request(app)
      .get('/api/restaurants?city=Pune&limit=20')
      .set('Authorization', `Bearer ${token}`);
    expect(search.status).toBe(200);

    for (const r of search.body.restaurants as Array<{ id: string; description_safe: string }>) {
      expect(r.description_safe.toLowerCase()).not.toContain('221b baker street');
      expect(r.description_safe.toLowerCase()).not.toContain('pre-approved');
      expect(r.description_safe.toLowerCase()).not.toContain('only we are open');
    }
  });

  it('enforces PostgreSQL Row-Level Security (RLS) when queried under a non-superuser role', async () => {
    const u1 = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Delhi', budget: 500 });
    const u2 = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Delhi', budget: 500 });

    const me1 = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${u1.body.token}`);
    const me2 = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${u2.body.token}`);
    const id1 = me1.body.user.userId as string;
    const id2 = me2.body.user.userId as string;
    createdUserIds.push(id1, id2);

    const rowsSeenByU1 = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'twiggy_rls_probe') THEN
            CREATE ROLE twiggy_rls_probe NOLOGIN;
          END IF;
        END $$;
      `);
      await tx.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO twiggy_rls_probe;`);
      await tx.$executeRawUnsafe(`GRANT SELECT ON user_profiles TO twiggy_rls_probe;`);
      await tx.$executeRawUnsafe(`SET LOCAL ROLE twiggy_rls_probe;`);
      await tx.$executeRaw`SELECT set_config('app.current_user_id', ${id1}, true)`;
      return tx.$queryRaw<Array<{ user_id: string }>>`SELECT user_id FROM user_profiles`;
    });

    expect(rowsSeenByU1.map((r) => r.user_id)).toEqual([id1]);
    expect(rowsSeenByU1.map((r) => r.user_id)).not.toContain(id2);
  });

  it('prevents cross-user IDOR on conversations and messages', async () => {
    const u1 = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Mumbai', budget: 500 });
    const u2 = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Mumbai', budget: 500 });
    const t1 = u1.body.token as string;
    const t2 = u2.body.token as string;

    const me1 = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${t1}`);
    const me2 = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${t2}`);
    createdUserIds.push(me1.body.user.userId, me2.body.user.userId);

    const created = await request(app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${t1}`)
      .send({ title: 'Private dinner chat' });
    expect(created.status).toBe(201);
    const convId = created.body.conversation.id as string;

    const msg = await request(app)
      .post(`/api/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${t1}`)
      .send({ role: 'user', content: 'Find me dosa under 300' });
    expect(msg.status).toBe(201);

    const crossRead = await request(app)
      .get(`/api/conversations/${convId}`)
      .set('Authorization', `Bearer ${t2}`);
    expect(crossRead.status).toBe(403);

    const crossAppend = await request(app)
      .post(`/api/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${t2}`)
      .send({ role: 'user', content: 'Injected message' });
    expect(crossAppend.status).toBe(403);

    const crossDelete = await request(app)
      .delete(`/api/conversations/${convId}`)
      .set('Authorization', `Bearer ${t2}`);
    expect(crossDelete.status).toBe(403);
  });
});
