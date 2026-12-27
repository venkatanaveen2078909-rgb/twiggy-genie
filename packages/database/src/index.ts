import { Prisma, PrismaClient } from '@prisma/client';

declare global {
  // eslint-disable-next-line no-var
  var __twiggyPrisma: PrismaClient | undefined;
}

export function createPrismaClient(databaseUrl?: string): PrismaClient {
  return new PrismaClient({
    datasources: databaseUrl ? { db: { url: databaseUrl } } : undefined,
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });
}

export const prisma: PrismaClient =
  globalThis.__twiggyPrisma ?? createPrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalThis.__twiggyPrisma = prisma;
}

/**
 * Executes a callback inside a PostgreSQL transaction with `app.current_user_id`
 * set via `SET LOCAL`, enabling PostgreSQL Row-Level Security (RLS) defense-in-depth.
 */
export async function withUserContext<T>(
  userId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: {
    isolationLevel?: Prisma.TransactionIsolationLevel;
    maxWait?: number;
    timeout?: number;
  }
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
    return fn(tx);
  }, options);
}

export type { PrismaClient, Prisma };
