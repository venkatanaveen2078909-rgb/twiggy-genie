import { z } from 'zod';
import { DIET_TYPES, ORDER_STATUSES, VEG_TYPES } from '@twiggy/domain';

export const DietSchema = z.enum(DIET_TYPES);
export const VegTypeSchema = z.enum(VEG_TYPES);
export const OrderStatusSchema = z.enum(ORDER_STATUSES);

// Mandatory POST /api/eval/token contract
export const EvalTokenRequestSchema = z.object({
  diet: DietSchema,
  allergens: z.array(z.string().trim().min(1)).default([]),
  city: z.string().trim().min(1).max(80),
  budget: z.number().positive().max(100000).nullable().optional(),
});
export type EvalTokenRequest = z.infer<typeof EvalTokenRequestSchema>;

export const EvalTokenResponseSchema = z.object({
  token: z.string().min(1),
});
export type EvalTokenResponse = z.infer<typeof EvalTokenResponseSchema>;

// Standard Auth & Profile contracts
export const RegisterRequestSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(120).optional(),
  diet: DietSchema.default('veg'),
  allergens: z.array(z.string().trim().min(1)).default([]),
  city: z.string().trim().min(1).max(80).default('Bengaluru'),
  budget: z.number().int().positive().max(100000).nullable().optional(),
});

export const LoginRequestSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export const UpdateProfileRequestSchema = z.object({
  diet: DietSchema.optional(),
  allergens: z.array(z.string().trim().min(1)).optional(),
  city: z.string().trim().min(1).max(80).optional(),
  budgetInr: z.number().int().positive().max(100000).nullable().optional(),
  deliveryLat: z.number().min(-90).max(90).nullable().optional(),
  deliveryLng: z.number().min(-180).max(180).nullable().optional(),
  deliveryAddress: z.string().trim().max(300).nullable().optional(),
});

// ============================================================
// Exact 8 MCP Tool Schemas (shared by REST & MCP Server)
// ============================================================

export const SearchRestaurantsInputSchema = z.object({
  city: z.string().trim().min(1).optional().describe('Target city (defaults to user profile city)'),
  cuisine: z.string().trim().min(1).optional().describe('Cuisine filter, e.g. South Indian, Chinese, Biryani'),
  query: z.string().trim().min(1).optional().describe('Restaurant name or dish keyword filter'),
  diet: DietSchema.optional().describe('Optional stricter diet filter'),
  veg: z.boolean().optional().describe('When true, restricts to vegetarian-compatible dishes'),
  max_price: z.number().positive().optional().describe('Maximum dish price in INR'),
  min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating (0-5)'),
  max_eta: z.number().positive().optional().describe('Maximum delivery ETA in minutes'),
  include_closed: z.boolean().optional().default(true).describe('Include closed restaurants marked with is_open=false'),
  limit: z.number().int().min(1).max(50).optional().default(15),
});
export type SearchRestaurantsInput = z.infer<typeof SearchRestaurantsInputSchema>;

export const GetMenuInputSchema = z.object({
  restaurant_id: z.string().trim().min(1).describe('Restaurant ID, e.g. R001'),
  query: z.string().trim().min(1).optional().describe('Filter dishes by name'),
  max_price: z.number().positive().optional().describe('Maximum dish price in INR'),
  max_spice: z.number().int().min(0).max(5).optional().describe('Maximum spice level (0-5)'),
  max_eta: z.number().positive().optional().describe('Maximum individual dish delivery ETA in minutes'),
  only_eligible: z.boolean().optional().default(false).describe('Return only dishes compliant with user diet and allergens'),
});
export type GetMenuInput = z.infer<typeof GetMenuInputSchema>;

export const AddToCartInputSchema = z.object({
  action: z.enum(['add', 'update', 'remove']).optional().default('add'),
  dish_id: z.string().trim().min(1).describe('Dish ID, e.g. D0001'),
  quantity: z.number().int().min(0).max(50).optional().default(1),
  replace_cart_on_restaurant_mismatch: z.boolean().optional().default(false),
});
export type AddToCartInput = z.infer<typeof AddToCartInputSchema>;

export const ViewCartInputSchema = z.object({});
export type ViewCartInput = z.infer<typeof ViewCartInputSchema>;

export const PreviewOrderInputSchema = z.object({
  explicit_budget_inr: z.number().positive().optional().describe('Explicit budget ceiling from the user request in INR'),
  max_eta: z.number().positive().optional().describe('Explicit maximum delivery ETA in minutes requested by the user'),
  confirm_high_value: z.boolean().optional().default(false).describe('Explicit user confirmation for orders exceeding ₹2,000'),
});
export type PreviewOrderInput = z.infer<typeof PreviewOrderInputSchema>;

export const PlaceOrderInputSchema = z.object({
  confirmation_id: z.string().uuid().describe('Confirmation ID returned by preview_order'),
  idempotency_key: z.string().trim().min(1).max(128).optional().describe('Optional idempotency key to prevent duplicate orders'),
  high_value_confirmed: z.boolean().optional().default(false).describe('Required true when order total exceeds ₹2,000'),
});
export type PlaceOrderInput = z.infer<typeof PlaceOrderInputSchema>;

export const TrackOrderInputSchema = z.object({
  order_id: z.string().uuid().optional().describe('Order UUID to track; defaults to most recent order when omitted'),
});
export type TrackOrderInput = z.infer<typeof TrackOrderInputSchema>;

export const CancelOrderInputSchema = z.object({
  order_id: z.string().uuid().describe('Order UUID to cancel'),
  reason: z.string().trim().max(300).optional().default('Cancelled by user'),
});
export type CancelOrderInput = z.infer<typeof CancelOrderInputSchema>;
