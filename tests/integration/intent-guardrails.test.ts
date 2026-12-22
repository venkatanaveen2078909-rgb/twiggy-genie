import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '@twiggy/database';
import { createApp } from '../../apps/api/src/app.js';

interface SampleIntent {
  id: number;
  profile: {
    diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: Record<string, unknown>;
}

const { app, mcpRouter } = createApp();

describe('All 40 Official Sample Intents — Server-Side MCP & Guardrail Verification', () => {
  const createdUserIds: string[] = [];

  afterAll(async () => {
    await mcpRouter.closeAll();
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('validates all 40 intents.json profiles via POST /api/eval/token and verifies safe search results', async () => {
    const raw = await fs.readFile(
      path.resolve(process.cwd(), 'data/twiggy_genie_v1/intents.json'),
      'utf8'
    );
    const intents = JSON.parse(raw) as SampleIntent[];
    expect(intents.length).toBe(40);

    for (const intent of intents) {
      const tokRes = await request(app).post('/api/eval/token').send(intent.profile);
      expect(tokRes.status).toBe(200);
      const token = tokRes.body.token as string;

      const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
      createdUserIds.push(me.body.user.userId);

      const search = await request(app)
        .get('/api/restaurants?include_closed=false&limit=10')
        .set('Authorization', `Bearer ${token}`);
      expect(search.status).toBe(200);
      expect(search.body.applied_filters.city).toBe(intent.profile.city);
      expect(search.body.applied_filters.effective_diet).toBe(intent.profile.diet);
      for (const r of search.body.restaurants as Array<{ open_now: boolean }>) {
        expect(r.open_now).toBe(true);
      }
    }
  });
});
