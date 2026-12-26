import crypto from 'node:crypto';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { loadConfig } from '@twiggy/config';
import { McpHttpRouter } from './mcp/server/create-mcp-server.js';
import { requireAuth } from './middleware/auth.js';
import { errorHandler } from './middleware/error-handler.js';
import { logJson } from './observability/logger.js';
import { metrics } from './observability/metrics.js';
import { authRouter, profileRouter } from './routes/auth.js';
import { commerceRouter } from './routes/commerce.js';
import { evalRouter } from './routes/eval.js';
import { createHealthRouter } from './routes/health.js';

export function createApp() {
  const config = loadConfig();
  const app = express();
  const mcpRouter = new McpHttpRouter();

  app.set('trust proxy', 1);

  const helmetFn = (
    typeof helmet === 'function' ? helmet : (helmet as unknown as { default: unknown }).default
  ) as (options?: Record<string, unknown>) => express.RequestHandler;
  app.use(
    helmetFn({
      contentSecurityPolicy: false,
    })
  );

  const allowedOrigins = config.CORS_ORIGIN.split(',').map((s) => s.trim());
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
          cb(null, true);
          return;
        }
        cb(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
      exposedHeaders: ['Mcp-Session-Id'],
    })
  );

  app.use(express.json({ limit: '100kb' }));

  // Correlation ID + latency observability middleware
  app.use((req, res, next) => {
    const correlationId =
      (typeof req.headers['x-correlation-id'] === 'string' && req.headers['x-correlation-id']) ||
      crypto.randomUUID();
    req.correlationId = correlationId;
    res.setHeader('X-Correlation-Id', correlationId);

    const start = performance.now();
    res.on('finish', () => {
      const durationMs = performance.now() - start;
      const routeKey = `${req.method} ${req.baseUrl}${req.route?.path ?? req.path}`;
      metrics.recordHttp(routeKey, durationMs, res.statusCode);
      if (req.path !== '/health') {
        logJson('info', 'HTTP request completed', {
          correlationId,
          method: req.method,
          path: req.path,
          statusCode: res.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
          userId: req.userAuth?.userId ?? null,
        });
      }
    });
    next();
  });

  // Rate limiting (generous in test/eval, stricter on auth)
  const rateLimitFn = (
    typeof rateLimit === 'function'
      ? rateLimit
      : (rateLimit as unknown as { default: unknown }).default
  ) as (options?: Record<string, unknown>) => express.RequestHandler;
  const apiLimiter = rateLimitFn({
    windowMs: 60_000,
    max: config.NODE_ENV === 'test' ? 5000 : 300,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use(apiLimiter);

  // Public health & readiness
  app.use('/', createHealthRouter(() => mcpRouter.activeSessionCount));

  // Mandatory evaluation token endpoint: POST /api/eval/token
  app.use('/api/eval', evalRouter);

  // Standard Auth & Profile
  app.use('/api/auth', authRouter);
  app.use('/api/profile', profileRouter);

  // Authenticated Commerce REST & SSE endpoints
  app.use('/api', commerceRouter);

  // Authenticated MCP Streamable HTTP endpoint: /mcp
  app.all('/mcp', requireAuth, async (req, res, next) => {
    try {
      await mcpRouter.handleRequest(req, res);
    } catch (err) {
      next(err);
    }
  });

  app.use(errorHandler);

  return { app, mcpRouter };
}
