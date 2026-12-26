import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { loadConfig } from '@twiggy/config';
import { prisma } from '@twiggy/database';
import {
  NEXT_SIMULATED_STATUS,
  canTransitionOrderStatus,
  type OrderStatus,
} from '@twiggy/domain';
import { logJson } from '../observability/logger.js';
import { metrics } from '../observability/metrics.js';

export interface OrderSseEventPayload {
  orderId: string;
  userId: string;
  seq: number;
  from_status: string | null;
  to_status: string;
  note: string | null;
  occurred_at: string;
}

export const orderEventsBus = new EventEmitter();
orderEventsBus.setMaxListeners(200);

interface ClaimedJobRow {
  id: string;
  job_type: string;
  dedupe_key: string;
  payload: { orderId: string; targetStatus: OrderStatus };
  attempts: number;
  max_attempts: number;
}

/**
 * Processes due `BackgroundJob` rows using PostgreSQL `FOR UPDATE SKIP LOCKED`
 * so multiple worker instances cannot advance the same order twice and jobs
 * survive process restarts.
 */
export async function processDueOrderJobs(
  workerId = `worker-${process.pid}`,
  now: Date = new Date()
): Promise<number> {
  const config = loadConfig();

  const claimed = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<ClaimedJobRow[]>`
      SELECT id, job_type, dedupe_key, payload, attempts, max_attempts
      FROM background_jobs
      WHERE status = 'PENDING' AND run_at <= ${now}
      ORDER BY run_at ASC
      LIMIT 10
      FOR UPDATE SKIP LOCKED
    `;

    if (rows.length === 0) return [];

    const ids = rows.map((r) => r.id);
    await tx.$executeRaw`
      UPDATE background_jobs
      SET status = 'RUNNING',
          locked_at = ${now},
          locked_by = ${workerId},
          attempts = attempts + 1,
          updated_at = ${now}
      WHERE id = ANY(${ids}::uuid[])
    `;
    return rows;
  });

  let processed = 0;
  for (const job of claimed) {
    try {
      if (job.job_type === 'ADVANCE_ORDER_STATUS') {
        await executeAdvanceOrderJob(job, config.ORDER_STAGE_DELAY_MS, now);
      }
      await prisma.backgroundJob.update({
        where: { id: job.id },
        data: {
          status: 'COMPLETED',
          completedAt: new Date(),
          lockedAt: null,
          lockedBy: null,
        },
      });
      metrics.recordWorkerJob(true);
      processed += 1;
    } catch (err) {
      metrics.recordWorkerJob(false);
      const nextAttempts = job.attempts + 1;
      const isDead = nextAttempts >= job.max_attempts;
      const backoffMs = Math.min(60_000, 1000 * 2 ** nextAttempts);
      await prisma.backgroundJob.update({
        where: { id: job.id },
        data: {
          status: isDead ? 'DEAD_LETTER' : 'PENDING',
          runAt: isDead ? now : new Date(now.getTime() + backoffMs),
          lockedAt: null,
          lockedBy: null,
          lastError: err instanceof Error ? err.message : String(err),
        },
      });
      logJson(isDead ? 'error' : 'warn', 'Background job execution failed', {
        jobId: job.id,
        dedupeKey: job.dedupe_key,
        attempts: nextAttempts,
        deadLettered: isDead,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return processed;
}

async function executeAdvanceOrderJob(
  job: ClaimedJobRow,
  stageDelayMs: number,
  now: Date
): Promise<void> {
  const { orderId, targetStatus } = job.payload;

  const emitted = await prisma.$transaction(
    async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { restaurant: true },
      });
      if (!order) return null;

      const currentStatus = order.status as OrderStatus;
      if (currentStatus === 'CANCELLED' || currentStatus === 'DELIVERED') {
        return null;
      }
      if (currentStatus === targetStatus) {
        return null;
      }
      if (!canTransitionOrderStatus(currentStatus, targetStatus)) {
        return null;
      }

      const noteByStatus: Record<OrderStatus, string> = {
        PLACED: 'Order placed',
        ACCEPTED: `${order.restaurant.name} accepted your order`,
        PREPARING: `Kitchen is preparing your order at ${order.restaurant.name}`,
        OUT_FOR_DELIVERY: 'Delivery partner picked up your order and is on the way',
        DELIVERED: 'Order delivered. Enjoy your meal!',
        CANCELLED: 'Order cancelled',
      };

      await tx.order.update({
        where: { id: order.id },
        data: { status: targetStatus },
      });

      const statusEvent = await tx.orderStatusEvent.create({
        data: {
          orderId: order.id,
          userId: order.userId,
          fromStatus: currentStatus,
          toStatus: targetStatus,
          note: noteByStatus[targetStatus],
          occurredAt: now,
        },
      });

      await tx.outboxEvent.create({
        data: {
          aggregateType: 'Order',
          aggregateId: order.id,
          eventType: `ORDER_${targetStatus}`,
          payload: {
            orderId: order.id,
            userId: order.userId,
            seq: statusEvent.seq,
            fromStatus: currentStatus,
            toStatus: targetStatus,
          },
          publishedAt: now,
        },
      });

      const nextStatus = NEXT_SIMULATED_STATUS[targetStatus];
      if (nextStatus) {
        await tx.backgroundJob.upsert({
          where: { dedupeKey: `order:${order.id}:${nextStatus}` },
          update: {},
          create: {
            jobType: 'ADVANCE_ORDER_STATUS',
            dedupeKey: `order:${order.id}:${nextStatus}`,
            payload: { orderId: order.id, targetStatus: nextStatus },
            status: 'PENDING',
            runAt: new Date(now.getTime() + stageDelayMs),
          },
        });
      }

      return {
        orderId: order.id,
        userId: order.userId,
        seq: statusEvent.seq,
        from_status: currentStatus,
        to_status: targetStatus,
        note: statusEvent.note,
        occurred_at: statusEvent.occurredAt.toISOString(),
      } satisfies OrderSseEventPayload;
    },
    { isolationLevel: 'Serializable', timeout: 20_000, maxWait: 10_000 }
  );

  if (emitted) {
    orderEventsBus.emit(`order:${emitted.orderId}`, emitted);
    logJson('info', 'Order status advanced by simulator worker', {
      orderId: emitted.orderId,
      from: emitted.from_status,
      to: emitted.to_status,
      seq: emitted.seq,
    });
  }
}

export class OrderSimulatorWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly workerId = `worker-${crypto.randomBytes(4).toString('hex')}`;

  start(): void {
    if (this.timer) return;
    const config = loadConfig();

    // Recover any stale RUNNING jobs left behind by an ungraceful previous crash
    void prisma.backgroundJob
      .updateMany({
        where: {
          status: 'RUNNING',
          lockedAt: { lt: new Date(Date.now() - 30_000) },
        },
        data: { status: 'PENDING', lockedAt: null, lockedBy: null },
      })
      .catch((err) => {
        logJson('warn', 'Failed to recover stale RUNNING jobs on startup', {
          error: err instanceof Error ? err.message : String(err),
        });
      });

    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = true;
      processDueOrderJobs(this.workerId)
        .catch((err) => {
          logJson('error', 'Order simulator worker poll failed', {
            error: err instanceof Error ? err.message : String(err),
          });
        })
        .finally(() => {
          this.running = false;
        });
    }, config.ORDER_WORKER_POLL_MS);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
