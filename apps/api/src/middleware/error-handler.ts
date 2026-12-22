import type { NextFunction, Request, Response } from 'express';
import { AppError } from '@twiggy/application';
import { ZodError } from 'zod';
import { logJson } from '../observability/logger.js';

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const correlationId = req.correlationId ?? 'unknown';

  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      logJson('error', err.message, {
        correlationId,
        code: err.code,
        path: req.path,
      });
    }
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        details: err.details ?? null,
        correlation_id: correlationId,
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed.',
        details: { issues: err.issues },
        correlation_id: correlationId,
      },
    });
    return;
  }

  logJson('error', 'Unhandled API error', {
    correlationId,
    path: req.path,
    error: err instanceof Error ? err.message : String(err),
  });

  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred.',
      correlation_id: correlationId,
    },
  });
}
