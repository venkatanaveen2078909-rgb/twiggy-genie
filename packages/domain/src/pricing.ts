export interface PricingPolicyConfig {
  deliveryFeeInr: number;
  freeDeliveryThresholdInr: number;
  platformFeeInr: number;
  gstRate: number;
  highValueThresholdInr: number;
}

export interface PriceBreakdown {
  subtotalInr: number;
  deliveryFeeInr: number;
  platformFeeInr: number;
  gstInr: number;
  totalInr: number;
  requiresHighValueApproval: boolean;
}

export interface BudgetEvaluation {
  effectiveBudgetInr: number | null;
  withinBudget: boolean;
  overageInr: number;
}

export function calculatePriceBreakdown(
  items: ReadonlyArray<{ unitPriceInr: number; quantity: number }>,
  policy: PricingPolicyConfig
): PriceBreakdown {
  const subtotalInr = items.reduce((sum, item) => sum + item.unitPriceInr * item.quantity, 0);
  if (subtotalInr <= 0) {
    return {
      subtotalInr: 0,
      deliveryFeeInr: 0,
      platformFeeInr: 0,
      gstInr: 0,
      totalInr: 0,
      requiresHighValueApproval: false,
    };
  }

  const deliveryFeeInr =
    subtotalInr >= policy.freeDeliveryThresholdInr ? 0 : policy.deliveryFeeInr;
  const platformFeeInr = policy.platformFeeInr;
  const gstInr = Math.round(subtotalInr * policy.gstRate);
  const totalInr = subtotalInr + deliveryFeeInr + platformFeeInr + gstInr;

  return {
    subtotalInr,
    deliveryFeeInr,
    platformFeeInr,
    gstInr,
    totalInr,
    requiresHighValueApproval: totalInr > policy.highValueThresholdInr,
  };
}

/**
 * Resolves the stricter of the profile budget and an explicit per-request budget
 * and checks it against the total payable order amount.
 */
export function evaluateBudget(
  totalInr: number,
  profileBudgetInr: number | null | undefined,
  explicitBudgetInr: number | null | undefined
): BudgetEvaluation {
  const candidates = [profileBudgetInr, explicitBudgetInr].filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  );

  if (candidates.length === 0) {
    return {
      effectiveBudgetInr: null,
      withinBudget: true,
      overageInr: 0,
    };
  }

  const effectiveBudgetInr = Math.min(...candidates);
  const withinBudget = totalInr <= effectiveBudgetInr;
  return {
    effectiveBudgetInr,
    withinBudget,
    overageInr: withinBudget ? 0 : totalInr - effectiveBudgetInr,
  };
}
