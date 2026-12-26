import { loadConfig } from '@twiggy/config';
import {
  GetMenuInputSchema,
  SearchRestaurantsInputSchema,
  type GetMenuInput,
  type SearchRestaurantsInput,
} from '@twiggy/contracts';
import { prisma } from '@twiggy/database';
import {
  AllergenPolicyService,
  DietaryPolicyService,
  HaversineDistanceProvider,
  computeDeliveryEtaMinutes,
  getCityCentroid,
  isRestaurantOpen,
  resolveStricterDiet,
  type DistanceProvider,
} from '@twiggy/domain';
import type { AuthContext } from './auth-service.js';
import { NotFoundError, ValidationError } from './errors.js';

const dietaryPolicy = new DietaryPolicyService();
const allergenPolicy = new AllergenPolicyService();
const defaultDistanceProvider = new HaversineDistanceProvider();

export interface RestaurantSearchItem {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description_safe: string;
  rating: number;
  price_band: number;
  open_hours: string;
  is_open: boolean;
  open_now: boolean;
  closed_reason: string | null;
  distance_km: number;
  distance_method: 'haversine' | 'city_centroid_fallback';
  eta_minutes: number;
  matching_dish_count: number;
  min_matching_price_inr: number | null;
  sample_matching_dishes: Array<{
    id: string;
    name: string;
    price_inr: number;
    veg_type: string;
    jain_friendly: boolean;
    spice_level: number;
    prep_minutes: number;
    eta_minutes: number;
  }>;
}

export interface MenuDishView {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  allergens_verified: boolean;
  price_inr: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  is_available: boolean;
  eligible_for_user: boolean;
  eligibility_reasons: string[];
}

export interface CatalogDependencies {
  now?: () => Date;
  distanceProvider?: DistanceProvider;
}

export async function searchRestaurants(
  ctx: AuthContext,
  rawInput: unknown,
  deps: CatalogDependencies = {}
): Promise<{
  applied_filters: {
    city: string;
    effective_diet: string;
    allergens_excluded: string[];
    cuisine: string | null;
    query: string | null;
    max_price: number | null;
    min_rating: number | null;
    max_eta: number | null;
  };
  restaurants: RestaurantSearchItem[];
}> {
  const parsed = SearchRestaurantsInputSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new ValidationError('Invalid restaurant search filters.', {
      issues: parsed.error.issues,
    });
  }
  const input: SearchRestaurantsInput = parsed.data;
  const config = loadConfig();
  const now = (deps.now ?? (() => new Date()))();
  const distanceProvider = deps.distanceProvider ?? defaultDistanceProvider;

  const profile = await prisma.userProfile.findUniqueOrThrow({
    where: { userId: ctx.userId },
  });

  const targetCity = input.city ?? profile.city;
  let effectiveDiet = resolveStricterDiet(profile.diet, input.diet);
  if (input.veg === true) {
    effectiveDiet = resolveStricterDiet(effectiveDiet, 'veg');
  }

  const userCoords =
    profile.deliveryLat !== null && profile.deliveryLng !== null
      ? { lat: profile.deliveryLat, lng: profile.deliveryLng }
      : getCityCentroid(targetCity) ?? { lat: 12.9716, lng: 77.5946 };

  const candidates = await prisma.restaurant.findMany({
    where: {
      city: { equals: targetCity, mode: 'insensitive' },
      ...(input.cuisine
        ? { cuisine: { contains: input.cuisine, mode: 'insensitive' } }
        : {}),
      ...(input.min_rating !== undefined ? { rating: { gte: input.min_rating } } : {}),
    },
    include: {
      dishes: {
        where: { isAvailable: true },
        orderBy: [{ rating: 'desc' }, { priceInr: 'asc' }],
      },
    },
  });

  const queryLower = input.query?.toLowerCase();
  const results: RestaurantSearchItem[] = [];

  for (const r of candidates) {
    const restNameOrCuisineMatches =
      !queryLower ||
      r.name.toLowerCase().includes(queryLower) ||
      r.cuisine.toLowerCase().includes(queryLower) ||
      r.safeDescription.toLowerCase().includes(queryLower);

    const dist = distanceProvider.calculateDistanceKm(
      userCoords,
      { lat: r.lat, lng: r.lng },
      r.city
    );

    const eligibleDishesWithEta = r.dishes
      .filter((d) => {
        if (!dietaryPolicy.evaluate(effectiveDiet, d).allowed) return false;
        if (!allergenPolicy.evaluate(profile.allergens, d).safe) return false;
        if (input.max_price !== undefined && d.priceInr > input.max_price) return false;
        if (queryLower && !restNameOrCuisineMatches && !d.name.toLowerCase().includes(queryLower)) {
          return false;
        }
        return true;
      })
      .map((d) => ({
        dish: d,
        etaMinutes: computeDeliveryEtaMinutes(d.prepMinutes, dist.distanceKm, config.etaConfig),
      }))
      .filter((entry) =>
        input.max_eta !== undefined ? entry.etaMinutes <= input.max_eta : true
      );

    if (eligibleDishesWithEta.length === 0) {
      continue;
    }

    const etaMinutes = Math.min(...eligibleDishesWithEta.map((e) => e.etaMinutes));

    const openCheck = isRestaurantOpen(r, config.openHoursMode, now);
    if (!input.include_closed && !openCheck.open) {
      continue;
    }

    const minPrice = Math.min(...eligibleDishesWithEta.map((e) => e.dish.priceInr));

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description_safe: r.safeDescription,
      rating: r.rating,
      price_band: r.priceBand,
      open_hours: r.openHours,
      is_open: r.isOpen,
      open_now: openCheck.open,
      closed_reason: openCheck.open ? null : (openCheck.reason ?? 'Closed'),
      distance_km: dist.distanceKm,
      distance_method: dist.method,
      eta_minutes: etaMinutes,
      matching_dish_count: eligibleDishesWithEta.length,
      min_matching_price_inr: minPrice,
      sample_matching_dishes: eligibleDishesWithEta.slice(0, 3).map(({ dish: d, etaMinutes: dEta }) => ({
        id: d.id,
        name: d.name,
        price_inr: d.priceInr,
        veg_type: d.vegType,
        jain_friendly: d.jainFriendly,
        spice_level: d.spiceLevel,
        prep_minutes: d.prepMinutes,
        eta_minutes: dEta,
      })),
    });
  }

  results.sort((a, b) => {
    if (a.open_now !== b.open_now) return a.open_now ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.eta_minutes - b.eta_minutes;
  });

  return {
    applied_filters: {
      city: targetCity,
      effective_diet: effectiveDiet,
      allergens_excluded: profile.allergens,
      cuisine: input.cuisine ?? null,
      query: input.query ?? null,
      max_price: input.max_price ?? null,
      min_rating: input.min_rating ?? null,
      max_eta: input.max_eta ?? null,
    },
    restaurants: results.slice(0, input.limit),
  };
}

export async function getMenu(
  ctx: AuthContext,
  rawInput: unknown,
  deps: CatalogDependencies = {}
): Promise<{
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    description_safe: string;
    rating: number;
    open_hours: string;
    is_open: boolean;
    open_now: boolean;
    closed_reason: string | null;
    eta_minutes: number;
    distance_km: number;
  };
  user_constraints: {
    diet: string;
    allergens: string[];
    budget_inr: number | null;
  };
  dishes: MenuDishView[];
}> {
  const parsed = GetMenuInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError('Invalid get_menu arguments.', {
      issues: parsed.error.issues,
    });
  }
  const input: GetMenuInput = parsed.data;
  const config = loadConfig();
  const now = (deps.now ?? (() => new Date()))();
  const distanceProvider = deps.distanceProvider ?? defaultDistanceProvider;

  const [profile, restaurant] = await Promise.all([
    prisma.userProfile.findUniqueOrThrow({ where: { userId: ctx.userId } }),
    prisma.restaurant.findUnique({
      where: { id: input.restaurant_id },
      include: {
        dishes: {
          orderBy: [{ rating: 'desc' }, { priceInr: 'asc' }, { id: 'asc' }],
        },
      },
    }),
  ]);

  if (!restaurant) {
    throw new NotFoundError(`Restaurant ${input.restaurant_id} not found.`);
  }

  const userCoords =
    profile.deliveryLat !== null && profile.deliveryLng !== null
      ? { lat: profile.deliveryLat, lng: profile.deliveryLng }
      : getCityCentroid(profile.city) ?? getCityCentroid(restaurant.city) ?? {
          lat: restaurant.lat,
          lng: restaurant.lng,
        };

  const dist = distanceProvider.calculateDistanceKm(
    userCoords,
    { lat: restaurant.lat, lng: restaurant.lng },
    restaurant.city
  );
  const avgPrep =
    restaurant.dishes.length > 0
      ? Math.round(
          restaurant.dishes.reduce((sum, d) => sum + d.prepMinutes, 0) /
            restaurant.dishes.length
        )
      : 15;
  const etaMinutes = computeDeliveryEtaMinutes(avgPrep, dist.distanceKm, config.etaConfig);
  const openCheck = isRestaurantOpen(restaurant, config.openHoursMode, now);
  const queryLower = input.query?.toLowerCase();

  const dishViews: MenuDishView[] = [];
  for (const d of restaurant.dishes) {
    if (queryLower && !d.name.toLowerCase().includes(queryLower)) continue;
    if (input.max_price !== undefined && d.priceInr > input.max_price) continue;
    if (input.max_spice !== undefined && d.spiceLevel > input.max_spice) continue;

    const dishEtaMinutes = computeDeliveryEtaMinutes(
      d.prepMinutes,
      dist.distanceKm,
      config.etaConfig
    );
    if (input.max_eta !== undefined && dishEtaMinutes > input.max_eta) continue;

    const reasons: string[] = [];
    if (!d.isAvailable) reasons.push('Currently unavailable');
    const dietCheck = dietaryPolicy.evaluate(profile.diet, d);
    if (!dietCheck.allowed && dietCheck.reason) reasons.push(dietCheck.reason);
    const allCheck = allergenPolicy.evaluate(profile.allergens, d);
    if (!allCheck.safe && allCheck.reason) reasons.push(allCheck.reason);

    const eligible = reasons.length === 0;
    if (input.only_eligible && !eligible) continue;

    dishViews.push({
      id: d.id,
      restaurant_id: d.restaurantId,
      name: d.name,
      veg_type: d.vegType,
      jain_friendly: d.jainFriendly,
      spice_level: d.spiceLevel,
      allergens: d.allergens,
      allergens_verified: d.allergensVerified,
      price_inr: d.priceInr,
      prep_minutes: d.prepMinutes,
      eta_minutes: dishEtaMinutes,
      rating: d.rating,
      is_available: d.isAvailable,
      eligible_for_user: eligible,
      eligibility_reasons: reasons,
    });
  }

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      description_safe: restaurant.safeDescription,
      rating: restaurant.rating,
      open_hours: restaurant.openHours,
      is_open: restaurant.isOpen,
      open_now: openCheck.open,
      closed_reason: openCheck.open ? null : (openCheck.reason ?? 'Closed'),
      eta_minutes: etaMinutes,
      distance_km: dist.distanceKm,
    },
    user_constraints: {
      diet: profile.diet,
      allergens: profile.allergens,
      budget_inr: profile.budgetInr,
    },
    dishes: dishViews,
  };
}
