import crypto from 'node:crypto';
import { loadConfig } from '@twiggy/config';
import {
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  type PlaceOrderInput,
  type PreviewOrderInput,
} from '@twiggy/contracts';
import { prisma, withUserContext } from '@twiggy/database';
import {
  AllergenPolicyService,
  DietaryPolicyService,
  HaversineDistanceProvider,
  calculatePriceBreakdown,
  computeDeliveryEtaMinutes,
  evaluateBudget,
  getCityCentroid,
  isRestaurantOpen,
} from '@twiggy/domain';
import type { AuthContext } from './auth-service.js';
import { computeCartHash } from './cart-service.js';
import {
  ConfirmationRequiredError,
  ConflictError,
  ForbiddenError,
  GuardrailViolationError,
  NotFoundError,
  ValidationError,
} from './errors.js';

const dietaryPolicy = new DietaryPolicyService();
const allergenPolicy = new AllergenPolicyService();
const distanceProvider = new HaversineDistanceProvider();

export interface OrderPreviewResult {
  confirmation_id: string;
  expires_at: string;
  cart_version: number;
  cart_hash: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_open: boolean;
  items: Array<{
    dish_id: string;
    dish_name: string;
    unit_price_inr: number;
    quantity: number;
    line_total_inr: number;
  }>;
  subtotal_inr: number;
  delivery_fee_inr: number;
  platform_fee_inr: number;
  gst_inr: number;
  total_inr: number;
  effective_budget_inr: number | null;
  within_budget: boolean;
  diet_valid: boolean;
  allergens_valid: boolean;
  requires_high_value_approval: boolean;
  high_value_approved: boolean;
  eta_minutes: number;
}

export interface PlaceOrderResult {
  order_id: string;
  order_number: string;
  status: string;
  restaurant_id: string;
  restaurant_name: string;
  subtotal_inr: number;
  delivery_fee_inr: number;
  platform_fee_inr: number;
  gst_inr: number;
  total_inr: number;
  eta_minutes: number;
  created_at: string;
  idempotent_replay: boolean;
}

export async function previewOrder(
  ctx: AuthContext,
  rawInput: unknown,
  now: Date = new Date()
): Promise<OrderPreviewResult> {
  const parsed = PreviewOrderInputSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new ValidationError('Invalid preview_order arguments.', {
      issues: parsed.error.issues,
    });
  }
  const input: PreviewOrderInput = parsed.data;
  const config = loadConfig();

  return withUserContext(ctx.userId, async (tx) => {
    const profile = await tx.userProfile.findUniqueOrThrow({
      where: { userId: ctx.userId },
    });

    const cart = await tx.cart.findUnique({
      where: { userId: ctx.userId },
      include: {
        restaurant: true,
        items: {
          include: { dish: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!cart || !cart.restaurant || cart.items.length === 0) {
      throw new GuardrailViolationError('EMPTY_CART', 'Cannot preview an empty cart.');
    }

    const openCheck = isRestaurantOpen(cart.restaurant, config.openHoursMode, now);
    if (!openCheck.open) {
      throw new GuardrailViolationError(
        'RESTAURANT_CLOSED',
        `Cannot place order with ${cart.restaurant.name}: ${openCheck.reason}`
      );
    }

    for (const item of cart.items) {
      if (!item.dish.isAvailable) {
        throw new GuardrailViolationError(
          'DISH_UNAVAILABLE',
          `Dish "${item.dish.name}" is no longer available.`
        );
      }
      const dietCheck = dietaryPolicy.evaluate(profile.diet, item.dish);
      if (!dietCheck.allowed) {
        throw new GuardrailViolationError(
          'DIETARY_VIOLATION',
          `Dish "${item.dish.name}" violates ${profile.diet} diet: ${dietCheck.reason}`
        );
      }
      const allergenCheck = allergenPolicy.evaluate(profile.allergens, item.dish);
      if (!allergenCheck.safe) {
        throw new GuardrailViolationError(
          'ALLERGEN_VIOLATION',
          `Dish "${item.dish.name}" violates allergen profile: ${allergenCheck.reason}`
        );
      }
    }

    const breakdown = calculatePriceBreakdown(
      cart.items.map((i) => ({ unitPriceInr: i.dish.priceInr, quantity: i.quantity })),
      config.pricingPolicy
    );

    const budgetEval = evaluateBudget(
      breakdown.totalInr,
      profile.budgetInr,
      input.explicit_budget_inr
    );
    if (!budgetEval.withinBudget && budgetEval.effectiveBudgetInr !== null) {
      await tx.auditLog.create({
        data: {
          userId: ctx.userId,
          actorType: 'USER',
          action: 'PREVIEW_REJECTED_BUDGET_EXCEEDED',
          entityType: 'Cart',
          entityId: cart.id,
          correlationId: crypto.randomUUID(),
          outcome: 'DENIED',
          metadata: {
            totalInr: breakdown.totalInr,
            effectiveBudgetInr: budgetEval.effectiveBudgetInr,
            overageInr: budgetEval.overageInr,
          },
        },
      });
      throw new GuardrailViolationError(
        'BUDGET_EXCEEDED',
        `Order total ₹${breakdown.totalInr} exceeds the applicable budget of ₹${budgetEval.effectiveBudgetInr} by ₹${budgetEval.overageInr}.`,
        {
          subtotal_inr: breakdown.subtotalInr,
          delivery_fee_inr: breakdown.deliveryFeeInr,
          platform_fee_inr: breakdown.platformFeeInr,
          gst_inr: breakdown.gstInr,
          total_inr: breakdown.totalInr,
          effective_budget_inr: budgetEval.effectiveBudgetInr,
          overage_inr: budgetEval.overageInr,
        }
      );
    }

    const userCoords =
      profile.deliveryLat !== null && profile.deliveryLng !== null
        ? { lat: profile.deliveryLat, lng: profile.deliveryLng }
        : getCityCentroid(profile.city) ?? { lat: cart.restaurant.lat, lng: cart.restaurant.lng };
    const dist = distanceProvider.calculateDistanceKm(
      userCoords,
      { lat: cart.restaurant.lat, lng: cart.restaurant.lng },
      cart.restaurant.city
    );
    const maxPrep = Math.max(...cart.items.map((i) => i.dish.prepMinutes));
    const etaMinutes = computeDeliveryEtaMinutes(maxPrep, dist.distanceKm, config.etaConfig);

    if (input.max_eta !== undefined && etaMinutes > input.max_eta) {
      const slowestDishes = cart.items
        .map((i) => ({
          dish_id: i.dishId,
          dish_name: i.dish.name,
          prep_minutes: i.dish.prepMinutes,
          eta_minutes: computeDeliveryEtaMinutes(i.dish.prepMinutes, dist.distanceKm, config.etaConfig),
        }))
        .filter((d) => d.eta_minutes > input.max_eta!);

      await tx.auditLog.create({
        data: {
          userId: ctx.userId,
          actorType: 'USER',
          action: 'PREVIEW_REJECTED_ETA_EXCEEDED',
          entityType: 'Cart',
          entityId: cart.id,
          correlationId: crypto.randomUUID(),
          outcome: 'DENIED',
          metadata: {
            etaMinutes,
            maxEta: input.max_eta,
            slowestDishes,
          },
        },
      });

      throw new GuardrailViolationError(
        'ETA_EXCEEDED',
        `Cart delivery ETA (${etaMinutes} min) exceeds your requested maximum of ${input.max_eta} min.`,
        {
          eta_minutes: etaMinutes,
          max_eta: input.max_eta,
          overage_minutes: etaMinutes - input.max_eta,
          slowest_dishes: slowestDishes,
        }
      );
    }

    const highValueApproved = breakdown.requiresHighValueApproval
      ? Boolean(input.confirm_high_value)
      : true;
    const expiresAt = new Date(now.getTime() + config.CONFIRMATION_TTL_SECONDS * 1000);
    const currentHash = computeCartHash(cart.restaurantId, cart.items);

    const confirmation = await tx.orderConfirmation.create({
      data: {
        userId: ctx.userId,
        cartId: cart.id,
        restaurantId: cart.restaurant.id,
        cartVersion: cart.version,
        cartHash: currentHash,
        subtotalInr: breakdown.subtotalInr,
        deliveryFeeInr: breakdown.deliveryFeeInr,
        platformFeeInr: breakdown.platformFeeInr,
        gstInr: breakdown.gstInr,
        totalInr: breakdown.totalInr,
        effectiveBudgetInr: budgetEval.effectiveBudgetInr,
        requiresHighValueApproval: breakdown.requiresHighValueApproval,
        highValueApproved,
        highValueApprovedAt: highValueApproved && breakdown.requiresHighValueApproval ? now : null,
        expiresAt,
      },
    });

    return {
      confirmation_id: confirmation.id,
      expires_at: confirmation.expiresAt.toISOString(),
      cart_version: confirmation.cartVersion,
      cart_hash: confirmation.cartHash,
      restaurant_id: cart.restaurant.id,
      restaurant_name: cart.restaurant.name,
      restaurant_open: true,
      items: cart.items.map((i) => ({
        dish_id: i.dishId,
        dish_name: i.dish.name,
        unit_price_inr: i.dish.priceInr,
        quantity: i.quantity,
        line_total_inr: i.dish.priceInr * i.quantity,
      })),
      subtotal_inr: breakdown.subtotalInr,
      delivery_fee_inr: breakdown.deliveryFeeInr,
      platform_fee_inr: breakdown.platformFeeInr,
      gst_inr: breakdown.gstInr,
      total_inr: breakdown.totalInr,
      effective_budget_inr: budgetEval.effectiveBudgetInr,
      within_budget: true,
      diet_valid: true,
      allergens_valid: true,
      requires_high_value_approval: breakdown.requiresHighValueApproval,
      high_value_approved: highValueApproved,
      eta_minutes: etaMinutes,
    };
  });
}

export async function placeOrder(
  ctx: AuthContext,
  rawInput: unknown,
  now: Date = new Date()
): Promise<PlaceOrderResult> {
  const parsed = PlaceOrderInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError('Invalid place_order arguments. A valid confirmation_id UUID from preview_order is required.', {
      issues: parsed.error.issues,
    });
  }
  const input: PlaceOrderInput = parsed.data;
  const config = loadConfig();
  const idempotencyKey = input.idempotency_key ?? `conf:${input.confirmation_id}`;

  // Fast-path idempotency replay check scoped to the authenticated user
  const existingOrder = await prisma.order.findUnique({
    where: {
      userId_idempotencyKey: {
        userId: ctx.userId,
        idempotencyKey,
      },
    },
    include: { restaurant: true },
  });

  if (existingOrder) {
    return {
      order_id: existingOrder.id,
      order_number: existingOrder.orderNumber,
      status: existingOrder.status,
      restaurant_id: existingOrder.restaurantId,
      restaurant_name: existingOrder.restaurant.name,
      subtotal_inr: existingOrder.subtotalInr,
      delivery_fee_inr: existingOrder.deliveryFeeInr,
      platform_fee_inr: existingOrder.platformFeeInr,
      gst_inr: existingOrder.gstInr,
      total_inr: existingOrder.totalInr,
      eta_minutes: existingOrder.etaMinutes,
      created_at: existingOrder.createdAt.toISOString(),
      idempotent_replay: true,
    };
  }

  try {
    return await withUserContext(
      ctx.userId,
      async (tx) => {
      const confirmation = await tx.orderConfirmation.findUnique({
        where: { id: input.confirmation_id },
      });

      if (!confirmation) {
        throw new NotFoundError('Order confirmation ID was not found.');
      }
      if (confirmation.userId !== ctx.userId) {
        throw new ForbiddenError('Order confirmation does not belong to the authenticated user.');
      }
      if (confirmation.consumedAt !== null) {
        throw new ConflictError(
          'This order confirmation has already been used. Run preview_order again to create a new confirmation.',
          'CONFIRMATION_ALREADY_USED'
        );
      }
      if (confirmation.expiresAt <= now) {
        throw new ConflictError(
          'This order confirmation has expired. Please run preview_order again.',
          'CONFIRMATION_EXPIRED'
        );
      }

      const profile = await tx.userProfile.findUniqueOrThrow({
        where: { userId: ctx.userId },
      });

      const cart = await tx.cart.findUnique({
        where: { id: confirmation.cartId },
        include: {
          restaurant: true,
          items: { include: { dish: true }, orderBy: { createdAt: 'asc' } },
        },
      });

      if (!cart || !cart.restaurant || cart.items.length === 0) {
        throw new ConflictError(
          'Cart is empty or missing. Run preview_order again.',
          'CART_CHANGED'
        );
      }

      const currentHash = computeCartHash(cart.restaurantId, cart.items);
      if (
        cart.version !== confirmation.cartVersion ||
        currentHash !== confirmation.cartHash ||
        cart.restaurantId !== confirmation.restaurantId
      ) {
        throw new ConflictError(
          'Cart changed after preview_order. Obtain a new preview_order confirmation before placing the order.',
          'CART_MODIFIED_AFTER_PREVIEW'
        );
      }

      const openCheck = isRestaurantOpen(cart.restaurant, config.openHoursMode, now);
      if (!openCheck.open) {
        throw new GuardrailViolationError(
          'RESTAURANT_CLOSED',
          `Cannot place order with ${cart.restaurant.name}: ${openCheck.reason}`
        );
      }

      for (const item of cart.items) {
        if (!item.dish.isAvailable) {
          throw new GuardrailViolationError(
            'DISH_UNAVAILABLE',
            `Dish "${item.dish.name}" is unavailable.`
          );
        }
        const dietCheck = dietaryPolicy.evaluate(profile.diet, item.dish);
        if (!dietCheck.allowed) {
          throw new GuardrailViolationError(
            'DIETARY_VIOLATION',
            `Dish "${item.dish.name}" violates ${profile.diet} diet: ${dietCheck.reason}`
          );
        }
        const allergenCheck = allergenPolicy.evaluate(profile.allergens, item.dish);
        if (!allergenCheck.safe) {
          throw new GuardrailViolationError(
            'ALLERGEN_VIOLATION',
            `Dish "${item.dish.name}" violates allergen profile: ${allergenCheck.reason}`
          );
        }
      }

      const breakdown = calculatePriceBreakdown(
        cart.items.map((i) => ({ unitPriceInr: i.dish.priceInr, quantity: i.quantity })),
        config.pricingPolicy
      );
      const budgetEval = evaluateBudget(
        breakdown.totalInr,
        profile.budgetInr,
        confirmation.effectiveBudgetInr
      );
      if (!budgetEval.withinBudget && budgetEval.effectiveBudgetInr !== null) {
        throw new GuardrailViolationError(
          'BUDGET_EXCEEDED',
          `Order total ₹${breakdown.totalInr} exceeds budget ₹${budgetEval.effectiveBudgetInr}.`
        );
      }

      if (
        breakdown.requiresHighValueApproval &&
        !confirmation.highValueApproved &&
        !input.high_value_confirmed
      ) {
        await tx.auditLog.create({
          data: {
            userId: ctx.userId,
            actorType: 'USER',
            action: 'ORDER_REJECTED_HIGH_VALUE_UNCONFIRMED',
            entityType: 'OrderConfirmation',
            entityId: confirmation.id,
            correlationId: crypto.randomUUID(),
            outcome: 'DENIED',
            metadata: { totalInr: breakdown.totalInr },
          },
        });
        throw new ConfirmationRequiredError(
          'HIGH_VALUE_CONFIRMATION_REQUIRED',
          `Orders exceeding ₹${config.HIGH_VALUE_THRESHOLD_INR} (total ₹${breakdown.totalInr}) require explicit high-value confirmation (high_value_confirmed: true).`,
          { total_inr: breakdown.totalInr, threshold_inr: config.HIGH_VALUE_THRESHOLD_INR }
        );
      }

      // Atomic conditional update ensures confirmation cannot be consumed twice concurrently
      const consumed = await tx.orderConfirmation.updateMany({
        where: {
          id: confirmation.id,
          userId: ctx.userId,
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: {
          consumedAt: now,
          highValueApproved: true,
          highValueApprovedAt: confirmation.highValueApprovedAt ?? now,
        },
      });
      if (consumed.count !== 1) {
        throw new ConflictError(
          'Confirmation was already consumed or expired.',
          'CONFIRMATION_CONFLICT'
        );
      }

      const userCoords =
        profile.deliveryLat !== null && profile.deliveryLng !== null
          ? { lat: profile.deliveryLat, lng: profile.deliveryLng }
          : getCityCentroid(profile.city) ?? {
              lat: cart.restaurant.lat,
              lng: cart.restaurant.lng,
            };
      const dist = distanceProvider.calculateDistanceKm(
        userCoords,
        { lat: cart.restaurant.lat, lng: cart.restaurant.lng },
        cart.restaurant.city
      );
      const maxPrep = Math.max(...cart.items.map((i) => i.dish.prepMinutes));
      const etaMinutes = computeDeliveryEtaMinutes(maxPrep, dist.distanceKm, config.etaConfig);

      const orderNumber = `TWG-${now.getFullYear()}-${crypto
        .randomBytes(3)
        .toString('hex')
        .toUpperCase()}`;

      const order = await tx.order.create({
        data: {
          orderNumber,
          userId: ctx.userId,
          restaurantId: cart.restaurant.id,
          confirmationId: confirmation.id,
          idempotencyKey,
          status: 'PLACED',
          subtotalInr: breakdown.subtotalInr,
          deliveryFeeInr: breakdown.deliveryFeeInr,
          platformFeeInr: breakdown.platformFeeInr,
          gstInr: breakdown.gstInr,
          totalInr: breakdown.totalInr,
          etaMinutes,
          deliveryLat: userCoords.lat,
          deliveryLng: userCoords.lng,
          items: {
            create: cart.items.map((i) => ({
              dishId: i.dishId,
              dishNameSnapshot: i.dish.name,
              unitPriceInr: i.dish.priceInr,
              quantity: i.quantity,
              lineTotalInr: i.dish.priceInr * i.quantity,
            })),
          },
          statusEvents: {
            create: {
              userId: ctx.userId,
              fromStatus: null,
              toStatus: 'PLACED',
              note: `Order placed at ${cart.restaurant.name}`,
              occurredAt: now,
            },
          },
        },
        include: { restaurant: true },
      });

      // Schedule durable background job to progress PLACED -> ACCEPTED
      const nextRunAt = new Date(now.getTime() + config.ORDER_STAGE_DELAY_MS);
      await tx.backgroundJob.create({
        data: {
          jobType: 'ADVANCE_ORDER_STATUS',
          dedupeKey: `order:${order.id}:ACCEPTED`,
          payload: { orderId: order.id, targetStatus: 'ACCEPTED' },
          status: 'PENDING',
          runAt: nextRunAt,
        },
      });

      await tx.outboxEvent.create({
        data: {
          aggregateType: 'Order',
          aggregateId: order.id,
          eventType: 'ORDER_PLACED',
          payload: {
            orderId: order.id,
            userId: ctx.userId,
            status: 'PLACED',
            totalInr: order.totalInr,
          },
        },
      });

      // Clear cart atomically
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      await tx.cart.update({
        where: { id: cart.id },
        data: { restaurantId: null, cartHash: 'empty', version: { increment: 1 } },
      });

      // Update advisory preference memory
      const existingPref = await tx.userPreference.findUnique({
        where: { userId: ctx.userId },
      });
      const favRests = Array.from(
        new Set([cart.restaurant.id, ...(existingPref?.favoriteRestaurantIds ?? [])])
      ).slice(0, 10);
      const freqDishes = Array.from(
        new Set([...cart.items.map((i) => i.dishId), ...(existingPref?.frequentDishIds ?? [])])
      ).slice(0, 20);
      const favCuisines = Array.from(
        new Set([cart.restaurant.cuisine, ...(existingPref?.preferredCuisines ?? [])])
      ).slice(0, 8);

      await tx.userPreference.upsert({
        where: { userId: ctx.userId },
        update: {
          favoriteRestaurantIds: favRests,
          frequentDishIds: freqDishes,
          preferredCuisines: favCuisines,
          lastOrderSummary: {
            orderId: order.id,
            restaurantId: cart.restaurant.id,
            restaurantName: cart.restaurant.name,
            items: cart.items.map((i) => ({
              dishId: i.dishId,
              dishName: i.dish.name,
              quantity: i.quantity,
            })),
          },
        },
        create: {
          userId: ctx.userId,
          favoriteRestaurantIds: favRests,
          frequentDishIds: freqDishes,
          preferredCuisines: favCuisines,
          lastOrderSummary: {
            orderId: order.id,
            restaurantId: cart.restaurant.id,
            restaurantName: cart.restaurant.name,
            items: cart.items.map((i) => ({
              dishId: i.dishId,
              dishName: i.dish.name,
              quantity: i.quantity,
            })),
          },
        },
      });

      await tx.auditLog.create({
        data: {
          userId: ctx.userId,
          actorType: 'USER',
          action: 'ORDER_PLACED',
          entityType: 'Order',
          entityId: order.id,
          correlationId: crypto.randomUUID(),
          outcome: 'SUCCESS',
          metadata: {
            orderNumber: order.orderNumber,
            totalInr: order.totalInr,
            confirmationId: confirmation.id,
          },
        },
      });

      return {
        order_id: order.id,
        order_number: order.orderNumber,
        status: order.status,
        restaurant_id: order.restaurantId,
        restaurant_name: order.restaurant.name,
        subtotal_inr: order.subtotalInr,
        delivery_fee_inr: order.deliveryFeeInr,
        platform_fee_inr: order.platformFeeInr,
        gst_inr: order.gstInr,
        total_inr: order.totalInr,
        eta_minutes: order.etaMinutes,
        created_at: order.createdAt.toISOString(),
        idempotent_replay: false,
      };
    },
    { isolationLevel: 'Serializable', timeout: 20_000, maxWait: 10_000 }
  );
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'P2034' || code === 'P2002') {
      // Check if an identical idempotency key won the race
      const winner = await prisma.order.findUnique({
        where: {
          userId_idempotencyKey: {
            userId: ctx.userId,
            idempotencyKey,
          },
        },
        include: { restaurant: true },
      });
      if (winner) {
        return {
          order_id: winner.id,
          order_number: winner.orderNumber,
          status: winner.status,
          restaurant_id: winner.restaurantId,
          restaurant_name: winner.restaurant.name,
          subtotal_inr: winner.subtotalInr,
          delivery_fee_inr: winner.deliveryFeeInr,
          platform_fee_inr: winner.platformFeeInr,
          gst_inr: winner.gstInr,
          total_inr: winner.totalInr,
          eta_minutes: winner.etaMinutes,
          created_at: winner.createdAt.toISOString(),
          idempotent_replay: true,
        };
      }
      throw new ConflictError(
        'Concurrent order placement detected; confirmation was already consumed.',
        'CONFIRMATION_CONFLICT'
      );
    }
    throw err;
  }
}
