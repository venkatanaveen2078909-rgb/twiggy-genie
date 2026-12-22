export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

const ALLOWED_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['OUT_FOR_DELIVERY'],
  OUT_FOR_DELIVERY: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

export const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set(['PLACED', 'ACCEPTED']);

export const NEXT_SIMULATED_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'PREPARING',
  PREPARING: 'OUT_FOR_DELIVERY',
  OUT_FOR_DELIVERY: 'DELIVERED',
};

export function canTransitionOrderStatus(from: OrderStatus, to: OrderStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function canCancelOrder(status: OrderStatus): { allowed: boolean; reason?: string } {
  if (CANCELLABLE_STATUSES.has(status)) {
    return { allowed: true };
  }
  if (status === 'CANCELLED') {
    return { allowed: false, reason: 'Order is already cancelled.' };
  }
  if (status === 'DELIVERED') {
    return { allowed: false, reason: 'Delivered orders cannot be cancelled.' };
  }
  return {
    allowed: false,
    reason: `Orders in ${status} status can no longer be cancelled (kitchen preparation has started).`,
  };
}
