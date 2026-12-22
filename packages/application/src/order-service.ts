import crypto from 'node:crypto';
import {
  CancelOrderInputSchema,
  TrackOrderInputSchema,
} from '@twiggy/contracts';
import { withUserContext } from '@twiggy/database';
import { canCancelOrder, type OrderStatus } from '@twiggy/domain';
import type { AuthContext } from './auth-service.js';
import {
  ForbiddenError,
  GuardrailViolationError,
  NotFoundError,
  ValidationError,
} from './errors.js';

export interface OrderTimelineEvent {
  seq: number;
  from_status: string | null;
  to_status: string;
  note: string | null;
  occurred_at: string;
}

export interface OrderView {
  order_id: string;
  order_number: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  subtotal_inr: number;
  delivery_fee_inr: number;
  platform_fee_inr: number;
  gst_inr: number;
  total_inr: number;
  eta_minutes: number;
  cancellation_reason: string | null;
  cancelled_at: string | null;
  created_at: string;
  items: Array<{
    dish_id: string;
    dish_name: string;
    unit_price_inr: number;
    quantity: number;
    line_total_inr: number;
  }>;
  timeline: OrderTimelineEvent[];
}

export async function trackOrder(
  ctx: AuthContext,
  rawInput: unknown = {}
): Promise<OrderView> {
  const parsed = TrackOrderInputSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new ValidationError('Invalid track_order arguments.', {
      issues: parsed.error.issues,
    });
  }
  const { order_id } = parsed.data;

  return withUserContext(ctx.userId, async (tx) => {
    const order = order_id
      ? await tx.order.findUnique({
          where: { id: order_id },
          include: {
            restaurant: true,
            items: true,
            statusEvents: { orderBy: { seq: 'asc' } },
          },
        })
      : await tx.order.findFirst({
          where: { userId: ctx.userId },
          orderBy: { createdAt: 'desc' },
          include: {
            restaurant: true,
            items: true,
            statusEvents: { orderBy: { seq: 'asc' } },
          },
        });

    if (!order) {
      throw new NotFoundError(
        order_id ? `Order ${order_id} was not found.` : 'You have no orders yet.'
      );
    }

    if (order.userId !== ctx.userId) {
      throw new ForbiddenError('You are not authorized to access this order.');
    }

    return toOrderView(order);
  });
}

export async function listOrders(ctx: AuthContext): Promise<OrderView[]> {
  return withUserContext(ctx.userId, async (tx) => {
    const orders = await tx.order.findMany({
      where: { userId: ctx.userId },
      orderBy: { createdAt: 'desc' },
      take: 25,
      include: {
        restaurant: true,
        items: true,
        statusEvents: { orderBy: { seq: 'asc' } },
      },
    });
    return orders.map(toOrderView);
  });
}

export async function cancelOrder(
  ctx: AuthContext,
  rawInput: unknown,
  now: Date = new Date()
): Promise<{
  order_id: string;
  order_number: string;
  status: 'CANCELLED';
  cancelled_at: string;
  reason: string;
}> {
  const parsed = CancelOrderInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError('Invalid cancel_order arguments.', {
      issues: parsed.error.issues,
    });
  }
  const { order_id, reason } = parsed.data;

  return withUserContext(
    ctx.userId,
    async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: order_id },
      });

      if (!order) {
        throw new NotFoundError(`Order ${order_id} was not found.`);
      }
      if (order.userId !== ctx.userId) {
        throw new ForbiddenError('You are not authorized to cancel this order.');
      }

      const policy = canCancelOrder(order.status as OrderStatus);
      if (!policy.allowed) {
        throw new GuardrailViolationError(
          'CANCELLATION_NOT_ALLOWED',
          policy.reason ?? 'Order cannot be cancelled in its current status.'
        );
      }

      const updated = await tx.order.update({
        where: { id: order.id },
        data: {
          status: 'CANCELLED',
          cancellationReason: reason,
          cancelledAt: now,
        },
      });

      await tx.orderStatusEvent.create({
        data: {
          orderId: order.id,
          userId: ctx.userId,
          fromStatus: order.status,
          toStatus: 'CANCELLED',
          note: reason,
          occurredAt: now,
        },
      });

      // Cancel any pending advancement jobs for this order
      await tx.backgroundJob.updateMany({
        where: {
          dedupeKey: { startsWith: `order:${order.id}:` },
          status: { in: ['PENDING', 'FAILED'] },
        },
        data: {
          status: 'COMPLETED',
          completedAt: now,
          lastError: 'Cancelled due to user order cancellation',
        },
      });

      await tx.outboxEvent.create({
        data: {
          aggregateType: 'Order',
          aggregateId: order.id,
          eventType: 'ORDER_CANCELLED',
          payload: {
            orderId: order.id,
            userId: ctx.userId,
            reason,
          },
        },
      });

      await tx.auditLog.create({
        data: {
          userId: ctx.userId,
          actorType: 'USER',
          action: 'ORDER_CANCELLED',
          entityType: 'Order',
          entityId: order.id,
          correlationId: crypto.randomUUID(),
          outcome: 'SUCCESS',
          metadata: { fromStatus: order.status, reason },
        },
      });

      return {
        order_id: updated.id,
        order_number: updated.orderNumber,
        status: 'CANCELLED',
        cancelled_at: now.toISOString(),
        reason,
      };
    },
    { isolationLevel: 'Serializable' }
  );
}

export async function getOrderEventsSince(
  ctx: AuthContext,
  orderId: string,
  afterSeq: number
): Promise<OrderTimelineEvent[]> {
  return withUserContext(ctx.userId, async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: { id: true, userId: true },
    });
    if (!order) {
      throw new NotFoundError(`Order ${orderId} was not found.`);
    }
    if (order.userId !== ctx.userId) {
      throw new ForbiddenError('You are not authorized to subscribe to this order.');
    }

    const events = await tx.orderStatusEvent.findMany({
      where: {
        orderId,
        userId: ctx.userId,
        seq: { gt: afterSeq },
      },
      orderBy: { seq: 'asc' },
    });

    return events.map((e) => ({
      seq: e.seq,
      from_status: e.fromStatus,
      to_status: e.toStatus,
      note: e.note,
      occurred_at: e.occurredAt.toISOString(),
    }));
  });
}

function toOrderView(order: {
  id: string;
  orderNumber: string;
  restaurantId: string;
  status: string;
  subtotalInr: number;
  deliveryFeeInr: number;
  platformFeeInr: number;
  gstInr: number;
  totalInr: number;
  etaMinutes: number;
  cancellationReason: string | null;
  cancelledAt: Date | null;
  createdAt: Date;
  restaurant: { name: string };
  items: Array<{
    dishId: string;
    dishNameSnapshot: string;
    unitPriceInr: number;
    quantity: number;
    lineTotalInr: number;
  }>;
  statusEvents: Array<{
    seq: number;
    fromStatus: string | null;
    toStatus: string;
    note: string | null;
    occurredAt: Date;
  }>;
}): OrderView {
  return {
    order_id: order.id,
    order_number: order.orderNumber,
    restaurant_id: order.restaurantId,
    restaurant_name: order.restaurant.name,
    status: order.status as OrderStatus,
    subtotal_inr: order.subtotalInr,
    delivery_fee_inr: order.deliveryFeeInr,
    platform_fee_inr: order.platformFeeInr,
    gst_inr: order.gstInr,
    total_inr: order.totalInr,
    eta_minutes: order.etaMinutes,
    cancellation_reason: order.cancellationReason,
    cancelled_at: order.cancelledAt?.toISOString() ?? null,
    created_at: order.createdAt.toISOString(),
    items: order.items.map((i) => ({
      dish_id: i.dishId,
      dish_name: i.dishNameSnapshot,
      unit_price_inr: i.unitPriceInr,
      quantity: i.quantity,
      line_total_inr: i.lineTotalInr,
    })),
    timeline: order.statusEvents.map((e) => ({
      seq: e.seq,
      from_status: e.fromStatus,
      to_status: e.toStatus,
      note: e.note,
      occurred_at: e.occurredAt.toISOString(),
    })),
  };
}
