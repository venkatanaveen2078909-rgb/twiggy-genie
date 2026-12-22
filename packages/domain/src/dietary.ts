export const DIET_TYPES = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type DietType = (typeof DIET_TYPES)[number];

export const VEG_TYPES = ['veg', 'egg', 'nonveg'] as const;
export type VegType = (typeof VEG_TYPES)[number];

export interface DishDietaryInput {
  vegType: string | null | undefined;
  jainFriendly: boolean | null | undefined;
}

export interface DietaryCheckResult {
  allowed: boolean;
  reason?: string;
}

const DIET_STRICTNESS: Record<DietType, number> = {
  jain: 4,
  veg: 3,
  eggetarian: 2,
  nonveg: 1,
};

/**
 * Returns the stricter of two dietary requirements so a request filter can
 * tighten a user's profile diet but never relax it.
 */
export function resolveStricterDiet(profileDiet: DietType, requestedDiet?: DietType | null): DietType {
  if (!requestedDiet) {
    return profileDiet;
  }
  return DIET_STRICTNESS[requestedDiet] >= DIET_STRICTNESS[profileDiet]
    ? requestedDiet
    : profileDiet;
}

export class DietaryPolicyService {
  /**
   * Code-enforced dietary validation. Fails closed on missing or unknown metadata
   * for restrictive diets, and never infers Jain compliance from dish names.
   */
  evaluate(diet: DietType, dish: DishDietaryInput): DietaryCheckResult {
    const vegType = dish.vegType?.trim().toLowerCase();

    if (vegType !== 'veg' && vegType !== 'egg' && vegType !== 'nonveg') {
      return {
        allowed: false,
        reason: 'Dish dietary classification is missing or unverified.',
      };
    }

    switch (diet) {
      case 'jain': {
        if (vegType !== 'veg' || dish.jainFriendly !== true) {
          return {
            allowed: false,
            reason: 'Dish is not explicitly certified Jain-friendly.',
          };
        }
        return { allowed: true };
      }
      case 'veg': {
        if (vegType !== 'veg') {
          return {
            allowed: false,
            reason: `Dish is classified as ${vegType}, which violates vegetarian diet.`,
          };
        }
        return { allowed: true };
      }
      case 'eggetarian': {
        if (vegType !== 'veg' && vegType !== 'egg') {
          return {
            allowed: false,
            reason: 'Dish contains meat or seafood, which violates eggetarian diet.',
          };
        }
        return { allowed: true };
      }
      case 'nonveg': {
        return { allowed: true };
      }
    }
  }
}
