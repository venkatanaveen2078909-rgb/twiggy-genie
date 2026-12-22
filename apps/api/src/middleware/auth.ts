import type { NextFunction, Request, Response } from 'express';
import {
  ForbiddenError,
  UnauthorizedError,
  verifyUserJwt,
  type AuthContext,
} from '@twiggy/application';

declare global {
  namespace Express {
    interface Request {
      userAuth?: AuthContext;
      correlationId?: string;
    }
  }
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  return null;
}

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      throw new UnauthorizedError('Missing Authorization: Bearer <token> header.');
    }
    req.userAuth = await verifyUserJwt(token);
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.userAuth) {
    next(new UnauthorizedError());
    return;
  }
  if (req.userAuth.role !== 'ADMIN') {
    next(new ForbiddenError('Administrator role required.'));
    return;
  }
  next();
}
