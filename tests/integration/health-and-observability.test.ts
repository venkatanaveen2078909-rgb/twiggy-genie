import 'dotenv/config';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '@twiggy/database';
import { createApp } from '../../apps/api/src/app.js';

const { app, mcpRouter } = createApp();

describe('Health, Readiness & Observability Endpoints', () => {
  afterAll(async () => {
    await mcpRouter.closeAll();
    await prisma.$disconnect();
  });

  it('returns liveness status and echoes X-Correlation-Id on /health', async () => {
    const res = await request(app)
      .get('/health')
      .set('X-Correlation-Id', 'probe-corr-123');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(typeof res.body.uptime_seconds).toBe('number');
    expect(res.headers['x-correlation-id']).toBe('probe-corr-123');
  });

  it('returns database, worker queue, and MCP session counts on /ready', async () => {
    const res = await request(app).get('/ready');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ready');
    expect(res.body.database).toBe('connected');
    expect(typeof res.body.active_mcp_sessions).toBe('number');
    expect(typeof res.body.background_jobs.pending).toBe('number');
    expect(typeof res.body.background_jobs.dead_letter).toBe('number');
  });

  it('exposes structured metrics snapshot on /metrics', async () => {
    const res = await request(app).get('/metrics');
    expect(res.status).toBe(200);
    expect(res.body.http_routes).toBeDefined();
    expect(res.body.mcp_tools).toBeDefined();
    expect(res.body.worker).toBeDefined();
    expect(typeof res.body.active_mcp_sessions).toBe('number');
  });
});
