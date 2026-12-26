export interface UserProfile {
  userId: string;
  email: string | null;
  name: string;
  role: 'USER' | 'ADMIN' | 'EVAL';
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  city: string;
  budgetInr: number | null;
  deliveryAddress?: string | null;
}

export interface CartItem {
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

export interface CartData {
  cart_id: string;
  version: number;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_open: boolean;
  items: CartItem[];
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

export interface OrderPreviewData {
  confirmation_id: string;
  expires_at: string;
  restaurant_id: string;
  restaurant_name: string;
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
  requires_high_value_approval: boolean;
  high_value_approved: boolean;
  eta_minutes: number;
}

export interface OrderTimelineEvent {
  seq: number;
  from_status: string | null;
  to_status: string;
  note: string | null;
  occurred_at: string;
}

export interface OrderData {
  order_id: string;
  order_number: string;
  restaurant_id: string;
  restaurant_name: string;
  status: 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
  subtotal_inr: number;
  delivery_fee_inr: number;
  platform_fee_inr: number;
  gst_inr: number;
  total_inr: number;
  eta_minutes: number;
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
