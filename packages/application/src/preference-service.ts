import { withUserContext } from '@twiggy/database';
import type { AuthContext } from './auth-service.js';

export interface UserPreferenceView {
  favorite_restaurant_ids: string[];
  frequent_dish_ids: string[];
  preferred_cuisines: string[];
  preferred_spice_max: number | null;
  last_order_summary: unknown;
}

export async function getUserPreferences(ctx: AuthContext): Promise<UserPreferenceView> {
  return withUserContext(ctx.userId, async (tx) => {
    const pref = await tx.userPreference.findUnique({
      where: { userId: ctx.userId },
    });
    if (!pref) {
      return {
        favorite_restaurant_ids: [],
        frequent_dish_ids: [],
        preferred_cuisines: [],
        preferred_spice_max: null,
        last_order_summary: null,
      };
    }
    return {
      favorite_restaurant_ids: pref.favoriteRestaurantIds,
      frequent_dish_ids: pref.frequentDishIds,
      preferred_cuisines: pref.preferredCuisines,
      preferred_spice_max: pref.preferredSpiceMax,
      last_order_summary: pref.lastOrderSummary,
    };
  });
}
