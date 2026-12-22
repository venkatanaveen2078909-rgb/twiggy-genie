'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Flame,
  Loader2,
  Plus,
  Star,
  Wrench,
} from 'lucide-react';

interface ToolPartLike {
  type: string;
  toolName?: string;
  toolCallId?: string;
  state?: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
}

function resolveToolName(part: ToolPartLike): string {
  if (part.toolName) return part.toolName;
  if (part.type.startsWith('tool-')) return part.type.slice(5);
  return 'mcp_tool';
}

export function ToolTracePanel({
  parts,
  onQuickAddDish,
  onAskMenu,
}: {
  parts: ToolPartLike[];
  onQuickAddDish: (dishId: string) => void;
  onAskMenu: (restaurantId: string, restaurantName: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);

  const toolParts = parts.filter(
    (p) => p.type.startsWith('tool-') || p.type === 'dynamic-tool'
  );
  if (toolParts.length === 0) return null;

  return (
    <div className="mt-2 space-y-2">
      {/* Collapsible MCP Tool Execution Trace */}
      <div className="rounded-xl border border-stone-200 bg-stone-50/80 text-xs overflow-hidden">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="w-full px-3 py-2 flex items-center justify-between text-stone-700 hover:bg-stone-100/80 transition"
        >
          <span className="flex items-center gap-2 font-medium">
            <Wrench className="w-3.5 h-3.5 text-orange-600" />
            MCP Tool Execution Trace ({toolParts.length})
          </span>
          <span className="flex items-center gap-1 text-stone-500">
            {expanded ? 'Hide' : 'Inspect'}
            {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </span>
        </button>

        {expanded && (
          <div className="divide-y divide-stone-200 border-t border-stone-200 bg-white">
            {toolParts.map((part, idx) => {
              const name = resolveToolName(part);
              const out = part.output as { error?: { code?: string; message?: string } } | undefined;
              const isErr = part.state === 'output-error' || Boolean(out?.error);
              const isDone = part.state === 'output-available' || part.state === 'output-error';

              return (
                <div key={part.toolCallId ?? `${name}-${idx}`} className="p-2.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-stone-800">{name}</span>
                    {!isDone ? (
                      <span className="inline-flex items-center gap-1 text-amber-600">
                        <Loader2 className="w-3 h-3 animate-spin" /> Running
                      </span>
                    ) : isErr ? (
                      <span className="inline-flex items-center gap-1 text-red-600">
                        <AlertTriangle className="w-3 h-3" /> Blocked / Error
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-emerald-700">
                        <CheckCircle2 className="w-3 h-3" /> OK
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-stone-500 font-mono break-all">
                    args: {JSON.stringify(part.input ?? {})}
                  </div>
                  {part.output !== undefined && (
                    <pre className="text-[11px] bg-stone-50 border border-stone-100 rounded p-2 overflow-x-auto max-h-40 text-stone-700">
                      {JSON.stringify(part.output, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Rich Restaurant & Dish Cards extracted from MCP tool results */}
      {toolParts.map((part, idx) => {
        const name = resolveToolName(part);
        if (part.state !== 'output-available' || !part.output) return null;

        if (name === 'search_restaurants') {
          const data = part.output as {
            restaurants?: Array<{
              id: string;
              name: string;
              cuisine: string;
              rating: number;
              eta_minutes: number;
              open_now: boolean;
              min_matching_price_inr: number | null;
            }>;
          };
          const list = data.restaurants?.slice(0, 4) ?? [];
          if (list.length === 0) return null;
          return (
            <div key={`cards-rest-${idx}`} className="grid sm:grid-cols-2 gap-2">
              {list.map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-stone-200 bg-white p-3 shadow-xs flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-semibold text-sm text-stone-900">{r.name}</div>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                          r.open_now
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-red-50 text-red-700'
                        }`}
                      >
                        {r.open_now ? 'OPEN' : 'CLOSED'}
                      </span>
                    </div>
                    <div className="text-xs text-stone-500 mt-0.5">{r.cuisine}</div>
                    <div className="flex items-center gap-3 mt-2 text-xs text-stone-700">
                      <span className="inline-flex items-center gap-1">
                        <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                        {r.rating}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-stone-400" />
                        {r.eta_minutes} min
                      </span>
                      {r.min_matching_price_inr !== null && (
                        <span>From ₹{r.min_matching_price_inr}</span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onAskMenu(r.id, r.name)}
                    className="mt-2.5 w-full py-1.5 text-xs font-medium bg-orange-50 hover:bg-orange-100 text-orange-700 rounded-lg transition"
                  >
                    View Menu ({r.id})
                  </button>
                </div>
              ))}
            </div>
          );
        }

        if (name === 'get_menu') {
          const data = part.output as {
            restaurant?: { open_now: boolean };
            dishes?: Array<{
              id: string;
              name: string;
              veg_type: 'veg' | 'egg' | 'nonveg';
              jain_friendly: boolean;
              spice_level: number;
              allergens: string[];
              price_inr: number;
              eligible_for_user: boolean;
            }>;
          };
          const eligible = (data.dishes ?? []).filter((d) => d.eligible_for_user).slice(0, 6);
          if (eligible.length === 0) return null;
          return (
            <div key={`cards-menu-${idx}`} className="grid sm:grid-cols-2 gap-2">
              {eligible.map((d) => (
                <div
                  key={d.id}
                  className="rounded-xl border border-stone-200 bg-white p-2.5 shadow-xs flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          d.veg_type === 'veg'
                            ? 'bg-emerald-600'
                            : d.veg_type === 'egg'
                              ? 'bg-amber-500'
                              : 'bg-red-600'
                        }`}
                      />
                      <span className="font-medium text-xs text-stone-900 truncate">{d.name}</span>
                    </div>
                    <div className="flex items-center gap-2 mt-1 text-[11px] text-stone-500">
                      <span className="font-semibold text-stone-800">₹{d.price_inr}</span>
                      {d.jain_friendly && (
                        <span className="px-1.5 py-0.2 bg-emerald-50 text-emerald-700 rounded">
                          Jain
                        </span>
                      )}
                      {d.spice_level > 0 && (
                        <span className="inline-flex items-center gap-0.5">
                          <Flame className="w-3 h-3 text-orange-500" />
                          {d.spice_level}/5
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!data.restaurant?.open_now}
                    onClick={() => onQuickAddDish(d.id)}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-medium disabled:opacity-40"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
              ))}
            </div>
          );
        }

        if (name === 'preview_order') {
          const preview = part.output as {
            confirmation_id?: string;
            restaurant_name?: string;
            subtotal_inr?: number;
            delivery_fee_inr?: number;
            platform_fee_inr?: number;
            gst_inr?: number;
            total_inr?: number;
            eta_minutes?: number;
            requires_high_value_approval?: boolean;
          };
          if (!preview.confirmation_id) return null;
          return (
            <div
              key={`cards-preview-${idx}`}
              className="rounded-xl border border-orange-200 bg-orange-50/70 p-3 text-xs space-y-1.5"
            >
              <div className="flex items-center justify-between font-semibold text-stone-900">
                <span>Order Preview — {preview.restaurant_name}</span>
                <span>~{preview.eta_minutes} min</span>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-[11px] text-stone-600">
                <span>Subtotal</span>
                <span className="text-right">₹{preview.subtotal_inr}</span>
                <span>Delivery</span>
                <span className="text-right">
                  {preview.delivery_fee_inr === 0 ? 'FREE' : `₹${preview.delivery_fee_inr}`}
                </span>
                <span>Platform Fee</span>
                <span className="text-right">₹{preview.platform_fee_inr}</span>
                <span>GST (5%)</span>
                <span className="text-right">₹{preview.gst_inr}</span>
              </div>
              <div className="flex items-center justify-between font-bold text-stone-900 pt-1 border-t border-orange-200/70">
                <span>Total Payable</span>
                <span>₹{preview.total_inr}</span>
              </div>
              {preview.requires_high_value_approval && (
                <div className="text-[11px] text-amber-800 bg-amber-100/80 border border-amber-300 rounded px-2 py-1">
                  High-value order (&gt;₹2,000): explicit second confirmation required before placement.
                </div>
              )}
              <div className="text-[10px] font-mono text-stone-500">
                confirmation_id: {preview.confirmation_id}
              </div>
            </div>
          );
        }

        return null;
      })}
    </div>
  );
}
