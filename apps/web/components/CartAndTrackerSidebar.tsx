'use client';

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Minus,
  Plus,
  ShoppingBag,
  ShieldAlert,
  Trash2,
  Truck,
  XCircle,
} from 'lucide-react';
import type { CartData, OrderData, OrderPreviewData } from './types';

const ORDER_STEPS = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
] as const;

export function CartAndTrackerSidebar({
  cart,
  activeOrder,
  onCartChanged,
  onOrderCreated,
  onOrderUpdated,
  onSseStatusMessage,
}: {
  cart: CartData | null;
  activeOrder: OrderData | null;
  onCartChanged: (nextCart: CartData) => void;
  onOrderCreated: (orderId: string) => void;
  onOrderUpdated: (nextOrder: OrderData) => void;
  onSseStatusMessage: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<OrderPreviewData | null>(null);
  const [highValueChecked, setHighValueChecked] = useState(false);

  // Subscribe to authenticated SSE endpoint whenever an active non-terminal order exists
  useEffect(() => {
    if (!activeOrder) return;
    if (activeOrder.status === 'DELIVERED' || activeOrder.status === 'CANCELLED') return;

    const source = new EventSource(`/api/orders/${activeOrder.order_id}/events`);

    source.addEventListener('order_status', (event) => {
      try {
        const data = JSON.parse((event as MessageEvent).data) as {
          seq: number;
          from_status: string | null;
          to_status: OrderData['status'];
          note: string | null;
          occurred_at: string;
        };

        onOrderUpdated({
          ...activeOrder,
          status: data.to_status,
          timeline: activeOrder.timeline.some((t) => t.seq === data.seq)
            ? activeOrder.timeline
            : [...activeOrder.timeline, data],
        });

        if (data.from_status !== null) {
          onSseStatusMessage(
            `Live Update (${activeOrder.order_number}): ${data.to_status} — ${data.note ?? ''}`
          );
        }
      } catch {
        // Ignore malformed SSE keepalive frames
      }
    });

    return () => {
      source.close();
    };
  }, [activeOrder?.order_id, activeOrder?.status]);

  async function updateQty(dishId: string, quantity: number) {
    setBusy(true);
    setError(null);
    setPreview(null);
    try {
      const res = await fetch(`/api/proxy/cart/items/${encodeURIComponent(dishId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quantity }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? 'Failed to update cart.');
        return;
      }
      onCartChanged(data.cart);
    } finally {
      setBusy(false);
    }
  }

  async function clearAll() {
    setBusy(true);
    setError(null);
    setPreview(null);
    try {
      const res = await fetch('/api/proxy/cart', { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) onCartChanged(data.cart);
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewOrder() {
    setBusy(true);
    setError(null);
    setHighValueChecked(false);
    try {
      const res = await fetch('/api/proxy/orders/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? 'Order preview failed.');
        return;
      }
      setPreview(data.preview);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmPlaceOrder() {
    if (!preview) return;
    if (preview.requires_high_value_approval && !highValueChecked) {
      setError('Please check the >₹2,000 high-value confirmation box first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/proxy/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmation_id: preview.confirmation_id,
          high_value_confirmed: preview.requires_high_value_approval ? highValueChecked : false,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? 'Could not place order.');
        return;
      }
      setPreview(null);
      setHighValueChecked(false);
      onOrderCreated(data.order.order_id);
      const cartRes = await fetch('/api/proxy/cart');
      if (cartRes.ok) {
        const cartData = await cartRes.json();
        onCartChanged(cartData.cart);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelOrder() {
    if (!activeOrder) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/proxy/orders/${activeOrder.order_id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Cancelled by user in UI' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message ?? 'Cannot cancel order.');
        return;
      }
      onOrderUpdated({ ...activeOrder, status: 'CANCELLED' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="space-y-4">
      {/* Live Cart Card */}
      <section className="bg-white rounded-2xl border border-stone-200 shadow-xs p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-sm flex items-center gap-2 text-stone-900">
            <ShoppingBag className="w-4 h-4 text-orange-600" />
            Live Cart
          </h2>
          {cart && cart.items.length > 0 && (
            <button
              type="button"
              onClick={clearAll}
              disabled={busy}
              className="text-xs text-stone-400 hover:text-red-600 inline-flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear
            </button>
          )}
        </div>

        {!cart || cart.items.length === 0 ? (
          <p className="text-xs text-stone-500 py-4 text-center">
            Your cart is empty. Ask Genie or click + Add on any eligible dish.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="text-xs font-medium text-stone-700 bg-orange-50 px-2.5 py-1.5 rounded-lg flex items-center justify-between">
              <span>{cart.restaurant_name}</span>
              <span className={cart.restaurant_open ? 'text-emerald-700' : 'text-red-600'}>
                {cart.restaurant_open ? 'Open' : 'Closed'}
              </span>
            </div>

            <div className="divide-y divide-stone-100">
              {cart.items.map((item) => (
                <div key={item.dish_id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-stone-900 truncate">
                      {item.dish_name}
                    </div>
                    <div className="text-[11px] text-stone-500">
                      ₹{item.unit_price_inr} × {item.quantity} = ₹{item.line_total_inr}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => updateQty(item.dish_id, item.quantity - 1)}
                      className="w-6 h-6 rounded border border-stone-200 flex items-center justify-center hover:bg-stone-50"
                      aria-label={`Decrease ${item.dish_name}`}
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="w-5 text-center text-xs font-medium">{item.quantity}</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => updateQty(item.dish_id, item.quantity + 1)}
                      className="w-6 h-6 rounded border border-stone-200 flex items-center justify-center hover:bg-stone-50"
                      aria-label={`Increase ${item.dish_name}`}
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-stone-100 pt-2.5 space-y-1 text-xs text-stone-600">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>₹{cart.subtotal_inr}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery Fee</span>
                <span>{cart.delivery_fee_inr === 0 ? 'FREE' : `₹${cart.delivery_fee_inr}`}</span>
              </div>
              <div className="flex justify-between">
                <span>Platform Fee</span>
                <span>₹{cart.platform_fee_inr}</span>
              </div>
              <div className="flex justify-between">
                <span>GST (5%)</span>
                <span>₹{cart.gst_inr}</span>
              </div>
              <div className="flex justify-between font-bold text-sm text-stone-900 pt-1 border-t border-stone-100">
                <span>Total Payable</span>
                <span>₹{cart.total_inr}</span>
              </div>
              {cart.profile_budget_inr !== null && (
                <div
                  className={`text-[11px] pt-1 ${
                    cart.within_budget ? 'text-emerald-700' : 'text-red-600 font-medium'
                  }`}
                >
                  {cart.within_budget
                    ? `Within profile budget (₹${cart.profile_budget_inr})`
                    : `Exceeds profile budget by ₹${cart.overage_inr}`}
                </div>
              )}
            </div>

            {cart.warnings.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-2 space-y-1">
                {cart.warnings.map((w, i) => (
                  <div key={i} className="text-[11px] text-amber-800 flex items-start gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {!preview ? (
              <button
                type="button"
                disabled={busy}
                onClick={handlePreviewOrder}
                className="w-full py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold transition disabled:opacity-50"
              >
                Preview Order &amp; Checkout
              </button>
            ) : (
              <div className="rounded-xl border border-orange-200 bg-orange-50/70 p-3 space-y-2.5">
                <div className="text-xs font-semibold text-stone-900">
                  Order Preview Ready (ETA ~{preview.eta_minutes} min)
                </div>
                <div className="text-[11px] text-stone-600">
                  Confirmation ID: <span className="font-mono">{preview.confirmation_id.slice(0, 8)}...</span>
                </div>

                {preview.requires_high_value_approval && (
                  <label className="flex items-start gap-2 bg-amber-100/80 border border-amber-300 rounded-lg p-2 text-[11px] text-amber-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={highValueChecked}
                      onChange={(e) => setHighValueChecked(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <ShieldAlert className="w-3.5 h-3.5 inline mr-1" />
                      High-value order (&gt;₹2,000): confirm total of ₹{preview.total_inr}.
                    </span>
                  </label>
                )}

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleConfirmPlaceOrder}
                    className="flex-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                  >
                    Confirm &amp; Place Order
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPreview(null)}
                    className="px-3 py-2 rounded-lg border border-stone-200 bg-white text-xs text-stone-700"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="mt-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2">
            {error}
          </div>
        )}
      </section>

      {/* Live Order Tracker (SSE) */}
      {activeOrder && (
        <section className="bg-white rounded-2xl border border-stone-200 shadow-xs p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-semibold text-sm flex items-center gap-2 text-stone-900">
                <Truck className="w-4 h-4 text-orange-600" />
                Live Order Tracker
              </h2>
              <div className="text-[11px] text-stone-500 mt-0.5">
                {activeOrder.order_number} · {activeOrder.restaurant_name} · ₹{activeOrder.total_inr}
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                activeOrder.status === 'DELIVERED'
                  ? 'bg-emerald-100 text-emerald-800'
                  : activeOrder.status === 'CANCELLED'
                    ? 'bg-red-100 text-red-800'
                    : 'bg-orange-100 text-orange-800'
              }`}
            >
              {activeOrder.status}
            </span>
          </div>

          {activeOrder.status !== 'CANCELLED' && (
            <div className="space-y-1.5">
              {ORDER_STEPS.map((step, i) => {
                const currentIdx = ORDER_STEPS.indexOf(
                  activeOrder.status as (typeof ORDER_STEPS)[number]
                );
                const done = i <= currentIdx;
                return (
                  <div key={step} className="flex items-center gap-2 text-xs">
                    <CheckCircle2
                      className={`w-3.5 h-3.5 ${done ? 'text-emerald-600' : 'text-stone-300'}`}
                    />
                    <span className={done ? 'font-medium text-stone-900' : 'text-stone-400'}>
                      {step.replace(/_/g, ' ')}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          <div className="border-t border-stone-100 pt-2 space-y-1 max-h-36 overflow-y-auto">
            {activeOrder.timeline.map((evt) => (
              <div key={evt.seq} className="text-[11px] text-stone-600">
                <span className="font-mono text-stone-400 mr-1.5">#{evt.seq}</span>
                <span className="font-medium text-stone-800">{evt.to_status}</span>
                {evt.note ? ` — ${evt.note}` : ''}
              </div>
            ))}
          </div>

          {(activeOrder.status === 'PLACED' || activeOrder.status === 'ACCEPTED') && (
            <button
              type="button"
              disabled={busy}
              onClick={handleCancelOrder}
              className="w-full py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-medium inline-flex items-center justify-center gap-1.5"
            >
              <XCircle className="w-3.5 h-3.5" /> Cancel Order
            </button>
          )}
        </section>
      )}
    </aside>
  );
}
