export interface DishAllergenInput {
  allergens: readonly string[] | null | undefined;
  allergensVerified?: boolean | null;
}

export interface AllergenCheckResult {
  safe: boolean;
  matchedAllergens: string[];
  reason?: string;
}

const ALLERGEN_ALIAS_MAP: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  'monkey nut': 'peanut',
  'monkey nuts': 'peanut',
  arachis: 'peanut',

  tree_nut: 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  walnut: 'tree_nut',
  walnuts: 'tree_nut',
  pistachio: 'tree_nut',
  pistachios: 'tree_nut',
  hazelnut: 'tree_nut',
  hazelnuts: 'tree_nut',
  pecan: 'tree_nut',
  pecans: 'tree_nut',
  nut: 'tree_nut',
  nuts: 'tree_nut',

  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  butter: 'dairy',
  ghee: 'dairy',
  paneer: 'dairy',
  cheese: 'dairy',
  cream: 'dairy',
  curd: 'dairy',
  yogurt: 'dairy',
  yoghurt: 'dairy',
  whey: 'dairy',
  casein: 'dairy',

  gluten: 'gluten',
  wheat: 'gluten',
  maida: 'gluten',
  barley: 'gluten',
  rye: 'gluten',

  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  'soy bean': 'soy',
  'soya bean': 'soy',
  tofu: 'soy',
  edamame: 'soy',

  egg: 'egg',
  eggs: 'egg',
  anda: 'egg',

  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  shrimps: 'shellfish',
  crab: 'shellfish',
  crabs: 'shellfish',
  lobster: 'shellfish',
  lobsters: 'shellfish',
  mussel: 'shellfish',
  mussels: 'shellfish',
  oyster: 'shellfish',
  oysters: 'shellfish',
  clam: 'shellfish',
  clams: 'shellfish',
  crustacean: 'shellfish',
  crustaceans: 'shellfish',
};

/**
 * Normalizes case, whitespace, hyphens/underscores, and known Indian/culinary
 * allergen synonyms into canonical allergen keys.
 */
export function normalizeAllergenToken(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ');

  if (!cleaned) {
    return '';
  }

  const underscored = cleaned.replace(/\s+/g, '_');
  return ALLERGEN_ALIAS_MAP[cleaned] ?? ALLERGEN_ALIAS_MAP[underscored] ?? underscored;
}

export function normalizeAllergens(rawList: readonly string[] | null | undefined): string[] {
  if (!rawList || rawList.length === 0) {
    return [];
  }
  const unique = new Set<string>();
  for (const item of rawList) {
    const normalized = normalizeAllergenToken(item);
    if (normalized) {
      unique.add(normalized);
    }
  }
  return Array.from(unique);
}

export class AllergenPolicyService {
  /**
   * Checks a dish against a user's declared allergens. Fails closed if the user
   * has declared allergies and the dish's allergen metadata is missing or unverified.
   */
  evaluate(userAllergens: readonly string[], dish: DishAllergenInput): AllergenCheckResult {
    const normalizedUser = normalizeAllergens(userAllergens);
    if (normalizedUser.length === 0) {
      return { safe: true, matchedAllergens: [] };
    }

    if (dish.allergensVerified === false || !Array.isArray(dish.allergens)) {
      return {
        safe: false,
        matchedAllergens: [],
        reason: 'Dish allergen metadata is missing or unverified.',
      };
    }

    const dishSet = new Set(normalizeAllergens(dish.allergens));
    const matched = normalizedUser.filter((allergen) => dishSet.has(allergen));

    if (matched.length > 0) {
      return {
        safe: false,
        matchedAllergens: matched,
        reason: `Contains allergen(s): ${matched.join(', ')}.`,
      };
    }

    return { safe: true, matchedAllergens: [] };
  }
}
