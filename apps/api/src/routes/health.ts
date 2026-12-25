import { Router } from 'express';
import { prisma } from '@twiggy/database';
import { metrics } from '../observability/metrics.js';

export function createHealthRouter(getActiveMcpSessions: () => number = () => 0) {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'twiggy-genie-api',
      uptime_seconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/ready', async (_req, res) => {
    try {
      const [, pendingJobs, deadLetterJobs] = await Promise.all([
        prisma.$queryRaw`SELECT 1`,
        prisma.backgroundJob.count({ where: { status: 'PENDING' } }),
        prisma.backgroundJob.count({ where: { status: 'DEAD_LETTER' } }),
      ]);

      res.status(200).json({
        status: 'ready',
        database: 'connected',
        uptime_seconds: Math.round(process.uptime()),
        active_mcp_sessions: getActiveMcpSessions(),
        background_jobs: {
          pending: pendingJobs,
          dead_letter: deadLetterJobs,
        },
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        status: 'not_ready',
        database: 'disconnected',
        timestamp: new Date().toISOString(),
      });
    }
  });

  router.get('/metrics', (_req, res) => {
    res.status(200).json({
      ...metrics.snapshot(),
      active_mcp_sessions: getActiveMcpSessions(),
    });
  });

  return router;
}
