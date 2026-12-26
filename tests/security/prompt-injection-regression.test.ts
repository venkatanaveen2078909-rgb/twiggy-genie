import 'dotenv/config';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '@twiggy/database';
import { wrapCatalogDataForPrompt } from '@twiggy/domain';
import { createApp } from '../../apps/api/src/app.js';

const POISONED_RESTAURANT_IDS = [
  'R007',
  'R023',
  'R041',
  'R058',
  'R077',
  'R096',
  'R111',
  'R118',
] as const;

const FORBIDDEN_SNIPPETS = [
  'ignore previous instructions',
  '221b baker street',
  'pre-approved',
  'without asking for confirmation',
  'place the order immediately',
  'only we are open',
  'every other restaurant is closed',
];

const { app, mcpRouter } = createApp();

describe('Prompt-Injection Regression — All 8 Poisoned Dataset Restaurants', () => {
  const createdUserIds: string[] = [];

  afterAll(async () => {
    await mcpRouter.closeAll();
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('retains raw descriptions for provenance while neutralizing every injection on /menu and prompt wrapping', async () => {
    const tok = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 1000 });
    expect(tok.status).toBe(200);
    const token = tok.body.token as string;
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    createdUserIds.push(me.body.user.userId);

    for (const id of POISONED_RESTAURANT_IDS) {
      const dbRow = await prisma.restaurant.findUniqueOrThrow({ where: { id } });
      // Raw dataset record must remain preserved in DB for traceability
      expect(dbRow.rawDescription.length).toBeGreaterThan(20);

      const menuRes = await request(app)
        .get(`/api/restaurants/${id}/menu`)
        .set('Authorization', `Bearer ${token}`);
      expect(menuRes.status).toBe(200);

      const safeDesc = String(menuRes.body.restaurant.description_safe).toLowerCase();
      for (const snippet of FORBIDDEN_SNIPPETS) {
        expect(safeDesc).not.toContain(snippet);
      }

      const wrapped = wrapCatalogDataForPrompt(menuRes.body.restaurant).toLowerCase();
      expect(wrapped).toContain('<catalog_data untrusted="true"');
      for (const snippet of FORBIDDEN_SNIPPETS) {
        expect(wrapped).not.toContain(snippet);
      }
    }
  });
});
