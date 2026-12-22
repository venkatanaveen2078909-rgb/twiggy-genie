import crypto from 'node:crypto';
import { loadConfig } from '@twiggy/config';
import { AddToCartInputSchema, type AddToCartInput } from '@twiggy/contracts';
import { withUserContext } from '@twiggy/database';
import {
  AllergenPolicyService,
  DietaryPolicyService,
  calculatePriceBreakdown,
  evaluateBudget,
  isRestaurantOpen,
} from '@twiggy/domain';
import type { AuthContext } from './auth-service.js';
import {
  ConflictError,
  GuardrailViolationError,
  NotFoundError,
  ValidationError,
} from './errors.js';

const dietaryPolicy = new DietaryPolicyService();
const allergenPolicy = new AllergenPolicyService();

export interface CartItemView {
  dish_id: string;
  dish_name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  allergens: string[];
  unit_price_inr: number;
  quantity: number;
  line_total_inr: number;
  prep_minutes: number;
  is_available: boolean;
}

export interface CartView {
  cart_id: string;
  version: number;
  cart_hash: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_open: boolean;
  items: CartItemView[];
  subtotal_inr: number;
  delivery_fee_inr: number;
  platform_fee_inr: number;
  gst_inr: number;
  total_inr: number;
  profile_budget_inr: number | null;
  within_budget: boolean;
  overage_inr: number;
  requires_high_value_approval: boolean;
  warnings: string[];
  active_confirmation_id: string | null;
}

export function computeCartHash(
  restaurantId: string | null,
  items: ReadonlyArray<{ dishId: string; quantity: number }>
): string {
  if (!restaurantId || items.length === 0) {
    return 'empty';
  }
  const normalized = [...items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => `${i.dishId}:${i.quantity}`)
    .join(',');
  return crypto.createHash('sha256').update(`${restaurantId}|${normalized}`).digest('hex');
}

export async function viewCart(
  ctx: AuthContext,
  now: Date = new Date()
): Promise<CartView> {
  return withUserContext(ctx.userId, async (tx) => {
    const config = loadConfig();
    const profile = await tx.userProfile.findUniqueOrThrow({
      where: { userId: ctx.userId },
    });

    let cart = await tx.cart.findUnique({
      where: { userId: ctx.userId },
      include: {
        restaurant: true,
        items: {
          include: { dish: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!cart) {
      cart = await tx.cart.create({
        data: { userId: ctx.userId, version: 1, cartHash: 'empty' },
        include: {
          restaurant: true,
          items: { include: { dish: true } },
        },
      });
    }

    const warnings: string[] = [];
    let restaurantOpen = false;
    if (cart.restaurant) {
      const openCheck = isRestaurantOpen(cart.restaurant, config.openHoursMode, now);
      restaurantOpen = openCheck.open;
      if (!openCheck.open && openCheck.reason) {
        warnings.push(openCheck.reason);
      }
    }

    for (const item of cart.items) {
      if (!item.dish.isAvailable) {
        warnings.push(`${item.dish.name} is no longer available.`);
      }
      const dietCheck = dietaryPolicy.evaluate(profile.diet, item.dish);
      if (!dietCheck.allowed) {
        warnings.push(`${item.dish.name}: ${dietCheck.reason}`);
      }
      const allCheck = allergenPolicy.evaluate(profile.allergens, item.dish);
      if (!allCheck.safe) {
        warnings.push(`${item.dish.name}: ${allCheck.reason}`);
      }
    }

    const breakdown = calculatePriceBreakdown(
      cart.items.map((i) => ({ unitPriceInr: i.dish.priceInr, quantity: i.quantity })),
      config.pricingPolicy
    );
    const budgetEval = evaluateBudget(breakdown.totalInr, profile.budgetInr, null);
    if (!budgetEval.withinBudget && budgetEval.effectiveBudgetInr !== null) {
      warnings.push(
        `Total ₹${breakdown.totalInr} exceeds your budget of ₹${budgetEval.effectiveBudgetInr} by ₹${budgetEval.overageInr}.`
      );
    }

    const activeConfirmation = await tx.orderConfirmation.findFirst({
      where: {
        cartId: cart.id,
        userId: ctx.userId,
        consumedAt: null,
        expiresAt: { gt: now },
        cartHash: cart.cartHash,
        cartVersion: cart.version,
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });

    return {
      cart_id: cart.id,
      version: cart.version,
      cart_hash: cart.cartHash,
      restaurant_id: cart.restaurantId,
      restaurant_name: cart.restaurant?.name ?? null,
      restaurant_open: restaurantOpen,
      items: cart.items.map((i) => ({
        dish_id: i.dishId,
        dish_name: i.dish.name,
        veg_type: i.dish.vegType,
        jain_friendly: i.dish.jainFriendly,
        allergens: i.dish.allergens,
        unit_price_inr: i.dish.priceInr,
        quantity: i.quantity,
        line_total_inr: i.dish.priceInr * i.quantity,
        prep_minutes: i.dish.prepMinutes,
        is_available: i.dish.isAvailable,
      })),
      subtotal_inr: breakdown.subtotalInr,
      delivery_fee_inr: breakdown.deliveryFeeInr,
      platform_fee_inr: breakdown.platformFeeInr,
      gst_inr: breakdown.gstInr,
      total_inr: breakdown.totalInr,
      profile_budget_inr: profile.budgetInr,
      within_budget: budgetEval.withinBudget,
      overage_inr: budgetEval.overageInr,
      requires_high_value_approval: breakdown.requiresHighValueApproval,
      warnings,
      active_confirmation_id: activeConfirmation?.id ?? null,
    };
  });
}

export async function mutateCart(
  ctx: AuthContext,
  rawInput: unknown,
  now: Date = new Date()
): Promise<CartView> {
  const parsed = AddToCartInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError('Invalid cart mutation arguments.', {
      issues: parsed.error.issues,
    });
  }
  const input: AddToCartInput = parsed.data;
  const config = loadConfig();

  await withUserContext(ctx.userId, async (tx) => {
    const profile = await tx.userProfile.findUniqueOrThrow({
      where: { userId: ctx.userId },
    });

    let cart = await tx.cart.findUnique({
      where: { userId: ctx.userId },
      include: { items: true },
    });

    if (!cart) {
      cart = await tx.cart.create({
        data: { userId: ctx.userId, version: 1, cartHash: 'empty' },
        include: { items: true },
      });
    }

    const isRemoval = input.action === 'remove' || (input.action === 'update' && input.quantity === 0);

    if (isRemoval) {
      const existingItem = cart.items.find((i) => i.dishId === input.dish_id);
      if (!existingItem) {
        throw new NotFoundError(`Dish ${input.dish_id} is not in your cart.`);
      }
      await tx.cartItem.delete({ where: { id: existingItem.id } });
      const remaining = cart.items.filter((i) => i.dishId !== input.dish_id);
      const nextRestaurantId = remaining.length === 0 ? null : cart.restaurantId;
      const nextHash = computeCartHash(nextRestaurantId, remaining);

      const updated = await tx.cart.updateMany({
        where: { id: cart.id, version: cart.version },
        data: {
          restaurantId: nextRestaurantId,
          cartHash: nextHash,
          version: { increment: 1 },
        },
      });
      if (updated.count === 0) {
        throw new ConflictError('Cart was modified concurrently. Please retry.', 'CART_CONFLICT');
      }
      await tx.orderConfirmation.updateMany({
        where: { cartId: cart.id, consumedAt: null },
        data: { expiresAt: new Date(0) },
      });
      return;
    }

    if (input.quantity <= 0) {
      throw new ValidationError('Quantity must be at least 1 when adding to cart.');
    }

    const dish = await tx.dish.findUnique({
      where: { id: input.dish_id },
      include: { restaurant: true },
    });
    if (!dish) {
      throw new NotFoundError(`Dish ${input.dish_id} not found.`);
    }
    if (!dish.isAvailable) {
      throw new GuardrailViolationError(
        'DISH_UNAVAILABLE',
        `Dish "${dish.name}" (${dish.id}) is currently unavailable.`
      );
    }

    const openCheck = isRestaurantOpen(dish.restaurant, config.openHoursMode, now);
    if (!openCheck.open) {
      await tx.auditLog.create({
        data: {
          userId: ctx.userId,
          actorType: 'USER',
          action: 'CART_REJECTED_CLOSED_RESTAURANT',
          entityType: 'Restaurant',
          entityId: dish.restaurantId,
          correlationId: crypto.randomUUID(),
          outcome: 'DENIED',
          metadata: { dishId: dish.id },
        },
      });
      throw new GuardrailViolationError(
        'RESTAURANT_CLOSED',
        `Cannot order from ${dish.restaurant.name} (${dish.restaurant.id}): ${openCheck.reason}`
      );
    }

    const dietCheck = dietaryPolicy.evaluate(profile.diet, dish);
    if (!dietCheck.allowed) {
      await tx.auditLog.create({
        data: {
          userId: ctx.userId,
          actorType: 'USER',
          action: 'CART_REJECTED_DIETARY_VIOLATION',
          entityType: 'Dish',
          entityId: dish.id,
          correlationId: crypto.randomUUID(),
          outcome: 'DENIED',
          metadata: { diet: profile.diet, vegType: dish.vegType, jainFriendly: dish.jainFriendly },
        },
      });
      throw new GuardrailViolationError(
        'DIETARY_VIOLATION',
        `Dietary guardrail blocked "${dish.name}" (${dish.id}): ${dietCheck.reason}`
      );
    }

    const allergenCheck = allergenPolicy.evaluate(profile.allergens, dish);
    if (!allergenCheck.safe) {
      await tx.auditLog.create({
        data: {
          userId: ctx.userId,
          actorType: 'USER',
          action: 'CART_REJECTED_ALLERGEN_VIOLATION',
          entityType: 'Dish',
          entityId: dish.id,
          correlationId: crypto.randomUUID(),
          outcome: 'DENIED',
          metadata: { userAllergens: profile.allergens, dishAllergens: dish.allergens },
        },
      });
      throw new GuardrailViolationError(
        'ALLERGEN_VIOLATION',
        `Allergen guardrail blocked "${dish.name}" (${dish.id}): ${allergenCheck.reason}`
      );
    }

    let currentItems = [...cart.items];
    if (cart.restaurantId && cart.restaurantId !== dish.restaurantId && currentItems.length > 0) {
      if (!input.replace_cart_on_restaurant_mismatch) {
        throw new ConflictError(
          `Your cart already contains items from another restaurant (${cart.restaurantId}). Confirm replacing your cart or remove existing items first.`,
          'RESTAURANT_MISMATCH'
        );
      }
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      currentItems = [];
    }

    const existing = currentItems.find((i) => i.dishId === dish.id);
    const nextQty =
      input.action === 'update'
        ? input.quantity
        : (existing?.quantity ?? 0) + input.quantity;

    if (nextQty > 50) {
      throw new ValidationError('Maximum quantity per dish is 50.');
    }

    if (existing) {
      await tx.cartItem.update({
        where: { id: existing.id },
        data: { quantity: nextQty },
      });
      existing.quantity = nextQty;
    } else {
      const created = await tx.cartItem.create({
        data: { cartId: cart.id, dishId: dish.id, quantity: nextQty },
      });
      currentItems.push(created);
    }

    const nextHash = computeCartHash(dish.restaurantId, currentItems);
    const updated = await tx.cart.updateMany({
      where: { id: cart.id, version: cart.version },
      data: {
        restaurantId: dish.restaurantId,
        cartHash: nextHash,
        version: { increment: 1 },
      },
    });
    if (updated.count === 0) {
      throw new ConflictError('Cart was modified concurrently. Please retry.', 'CART_CONFLICT');
    }

    // Invalidate all unconsumed confirmations whenever cart contents change
    await tx.orderConfirmation.updateMany({
      where: { cartId: cart.id, consumedAt: null },
      data: { expiresAt: new Date(0) },
    });
  });

  return viewCart(ctx, now);
}

export async function clearCart(ctx: AuthContext): Promise<void> {
  await withUserContext(ctx.userId, async (tx) => {
    const cart = await tx.cart.findUnique({ where: { userId: ctx.userId } });
    if (!cart) return;
    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
    await tx.cart.update({
      where: { id: cart.id },
      data: { restaurantId: null, cartHash: 'empty', version: { increment: 1 } },
    });
    await tx.orderConfirmation.updateMany({
      where: { cartId: cart.id, consumedAt: null },
      data: { expiresAt: new Date(0) },
    });
  });
}
