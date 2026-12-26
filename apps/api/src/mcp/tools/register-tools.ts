import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  AppError,
  cancelOrder,
  getMenu,
  mutateCart,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
  type AuthContext,
} from '@twiggy/application';
import {
  AddToCartInputSchema,
  CancelOrderInputSchema,
  GetMenuInputSchema,
  PlaceOrderInputSchema,
  PreviewOrderInputSchema,
  SearchRestaurantsInputSchema,
  TrackOrderInputSchema,
  ViewCartInputSchema,
} from '@twiggy/contracts';
import { wrapCatalogDataForPrompt } from '@twiggy/domain';
import { logJson } from '../../observability/logger.js';
import { metrics } from '../../observability/metrics.js';

async function runTool<T extends object>(
  toolName: string,
  auth: AuthContext,
  fn: () => Promise<T>,
  wrapAsUntrustedCatalog = false
) {
  const started = performance.now();
  try {
    const result = await fn();
    const durationMs = performance.now() - started;
    metrics.recordMcpTool(toolName, durationMs, false);

    const textPayload = wrapAsUntrustedCatalog
      ? wrapCatalogDataForPrompt(result)
      : JSON.stringify(result, null, 2);

    return {
      content: [{ type: 'text' as const, text: textPayload }],
      structuredContent: result as Record<string, unknown>,
    };
  } catch (err) {
    const durationMs = performance.now() - started;
    metrics.recordMcpTool(toolName, durationMs, true);

    if (err instanceof AppError) {
      return {
        isError: true,
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify({
              error: {
                code: err.code,
                message: err.message,
                details: err.details ?? null,
              },
            }),
          },
        ],
      };
    }

    logJson('error', 'Unexpected MCP tool error', {
      toolName,
      userId: auth.userId,
      error: err instanceof Error ? err.message : String(err),
    });

    return {
      isError: true,
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({
            error: {
              code: 'INTERNAL_ERROR',
              message: 'Tool execution failed due to an unexpected internal error.',
            },
          }),
        },
      ],
    };
  }
}

export function registerTwiggyTools(server: McpServer, auth: AuthContext): void {
  server.registerTool(
    'search_restaurants',
    {
      title: 'Search Restaurants',
      description:
        'Search restaurants filtered by city, cuisine, dish query, dietary rules, max price, min rating, and max ETA. Automatically enforces authenticated user diet and allergen constraints.',
      inputSchema: SearchRestaurantsInputSchema.shape,
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runTool(
        'search_restaurants',
        auth,
        () => searchRestaurants(auth, args),
        true
      )
  );

  server.registerTool(
    'get_menu',
    {
      title: 'Get Restaurant Menu',
      description:
        'Retrieve dishes for a restaurant with prices, spice level, allergens, prep minutes, individual dish ETA, and per-user dietary/allergen eligibility.',
      inputSchema: GetMenuInputSchema.shape,
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runTool(
        'get_menu',
        auth,
        () => getMenu(auth, args),
        true
      )
  );

  server.registerTool(
    'add_to_cart',
    {
      title: 'Add or Modify Cart',
      description:
        'Add, update quantity, or remove dishes in the authenticated user cart. Enforces open restaurant, availability, dietary rules, and allergen safety.',
      inputSchema: AddToCartInputSchema.shape,
      annotations: { readOnlyHint: false },
    },
    async (args) =>
      runTool('add_to_cart', auth, async () => ({
        cart: await mutateCart(auth, args),
      }))
  );

  server.registerTool(
    'view_cart',
    {
      title: 'View Cart',
      description:
        'Return the authenticated user cart with quantities, fees, taxes, total payable amount, budget check, and warnings.',
      inputSchema: ViewCartInputSchema.shape,
      annotations: { readOnlyHint: true },
    },
    async () =>
      runTool('view_cart', auth, async () => ({
        cart: await viewCart(auth),
      }))
  );

  server.registerTool(
    'preview_order',
    {
      title: 'Preview Order',
      description:
        'Mandatory pre-checkout checkpoint. Validates diet, allergens, availability, explicit budget, and explicit max_eta, and issues a short-lived confirmation_id.',
      inputSchema: PreviewOrderInputSchema.shape,
      annotations: { readOnlyHint: false },
    },
    async (args) =>
      runTool(
        'preview_order',
        auth,
        () => previewOrder(auth, args)
      )
  );

  server.registerTool(
    'place_order',
    {
      title: 'Place Order',
      description:
        'Atomically consumes a valid preview_order confirmation_id and creates an order. Enforces explicit high-value confirmation above ₹2,000.',
      inputSchema: PlaceOrderInputSchema.shape,
      annotations: { readOnlyHint: false },
    },
    async (args) =>
      runTool(
        'place_order',
        auth,
        () => placeOrder(auth, args)
      )
  );

  server.registerTool(
    'track_order',
    {
      title: 'Track Order',
      description:
        'Retrieve live status and chronological timeline for an authenticated user order (defaults to latest order when order_id is omitted).',
      inputSchema: TrackOrderInputSchema.shape,
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runTool(
        'track_order',
        auth,
        () => trackOrder(auth, args)
      )
  );

  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel Order',
      description:
        'Cancel an authenticated user order if it is still in PLACED or ACCEPTED status.',
      inputSchema: CancelOrderInputSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async (args) =>
      runTool(
        'cancel_order',
        auth,
        () => cancelOrder(auth, args)
      )
  );
}
