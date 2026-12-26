import { Router } from 'express';
import {
  appendConversationMessage,
  cancelOrder,
  clearCart,
  createConversation,
  deleteConversation,
  getConversation,
  getMenu,
  getOrderEventsSince,
  getUserPreferences,
  listConversations,
  listOrders,
  mutateCart,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from '@twiggy/application';
import { prisma } from '@twiggy/database';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import {
  orderEventsBus,
  processDueOrderJobs,
  type OrderSseEventPayload,
} from '../workers/order-simulator.js';

export const commerceRouter = Router();

// All commerce endpoints require verified JWT
commerceRouter.use(requireAuth);

commerceRouter.get('/restaurants', async (req, res, next) => {
  try {
    const q = req.query;
    const result = await searchRestaurants(req.userAuth!, {
      city: typeof q.city === 'string' ? q.city : undefined,
      cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
      query: typeof q.query === 'string' ? q.query : undefined,
      diet: typeof q.diet === 'string' ? q.diet : undefined,
      veg: q.veg === 'true' ? true : undefined,
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_rating: q.min_rating ? Number(q.min_rating) : undefined,
      max_eta: q.max_eta ? Number(q.max_eta) : undefined,
      include_closed: q.include_closed === 'false' ? false : true,
      limit: q.limit ? Number(q.limit) : undefined,
    });
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});

commerceRouter.get('/restaurants/:id/menu', async (req, res, next) => {
  try {
    const q = req.query;
    const result = await getMenu(req.userAuth!, {
      restaurant_id: String(req.params.id),
      query: typeof q.query === 'string' ? q.query : undefined,
      max_price: q.max_price ? Number(q.max_price) : undefined,
      max_spice: q.max_spice !== undefined ? Number(q.max_spice) : undefined,
      max_eta: q.max_eta ? Number(q.max_eta) : undefined,
      only_eligible: q.only_eligible === 'true',
    });
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});

commerceRouter.get('/cart', async (req, res, next) => {
  try {
    const cart = await viewCart(req.userAuth!);
    res.status(200).json({ cart });
  } catch (err) {
    next(err);
  }
});

commerceRouter.post('/cart/items', async (req, res, next) => {
  try {
    const cart = await mutateCart(req.userAuth!, req.body);
    res.status(200).json({ cart });
  } catch (err) {
    next(err);
  }
});

commerceRouter.patch('/cart/items/:dishId', async (req, res, next) => {
  try {
    const cart = await mutateCart(req.userAuth!, {
      action: 'update',
      dish_id: String(req.params.dishId),
      quantity: req.body?.quantity,
    });
    res.status(200).json({ cart });
  } catch (err) {
    next(err);
  }
});

commerceRouter.delete('/cart/items/:dishId', async (req, res, next) => {
  try {
    const cart = await mutateCart(req.userAuth!, {
      action: 'remove',
      dish_id: String(req.params.dishId),
      quantity: 0,
    });
    res.status(200).json({ cart });
  } catch (err) {
    next(err);
  }
});

commerceRouter.delete('/cart', async (req, res, next) => {
  try {
    await clearCart(req.userAuth!);
    const cart = await viewCart(req.userAuth!);
    res.status(200).json({ cart });
  } catch (err) {
    next(err);
  }
});

commerceRouter.post('/orders/preview', async (req, res, next) => {
  try {
    const preview = await previewOrder(req.userAuth!, req.body);
    res.status(200).json({ preview });
  } catch (err) {
    next(err);
  }
});

commerceRouter.post('/orders', async (req, res, next) => {
  try {
    const order = await placeOrder(req.userAuth!, req.body);
    res.status(order.idempotent_replay ? 200 : 201).json({ order });
  } catch (err) {
    next(err);
  }
});

commerceRouter.get('/orders', async (req, res, next) => {
  try {
    await processDueOrderJobs().catch(() => {});
    const orders = await listOrders(req.userAuth!);
    res.status(200).json({ orders });
  } catch (err) {
    next(err);
  }
});

commerceRouter.get('/orders/:id', async (req, res, next) => {
  try {
    await processDueOrderJobs().catch(() => {});
    const order = await trackOrder(req.userAuth!, { order_id: String(req.params.id) });
    res.status(200).json({ order });
  } catch (err) {
    next(err);
  }
});

commerceRouter.post('/orders/:id/cancel', async (req, res, next) => {
  try {
    const result = await cancelOrder(req.userAuth!, {
      order_id: String(req.params.id),
      reason: req.body?.reason,
    });
    res.status(200).json({ order: result });
  } catch (err) {
    next(err);
  }
});

/**
 * Authenticated Server-Sent Events (SSE) stream for real-time order updates.
 * Supports `Last-Event-ID` reconnection and strictly enforces user ownership.
 */
commerceRouter.get('/orders/:id/events', async (req, res, next) => {
  try {
    const orderId = String(req.params.id);
    const auth = req.userAuth!;

    const lastEventHeader = req.headers['last-event-id'] ?? req.query.lastEventId;
    let lastSeq =
      typeof lastEventHeader === 'string' && /^\d+$/.test(lastEventHeader)
        ? Number(lastEventHeader)
        : 0;

    // Verifies ownership & advances any due simulator jobs before opening stream
    await processDueOrderJobs().catch(() => {});
    const missedEvents = await getOrderEventsSince(auth, orderId, lastSeq);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeSseEvent = (evt: {
      seq: number;
      from_status: string | null;
      to_status: string;
      note: string | null;
      occurred_at: string;
    }) => {
      if (evt.seq <= lastSeq) return;
      lastSeq = evt.seq;
      res.write(`id: ${evt.seq}\n`);
      res.write(`event: order_status\n`);
      res.write(`data: ${JSON.stringify({ order_id: orderId, ...evt })}\n\n`);
    };

    for (const evt of missedEvents) {
      writeSseEvent(evt);
    }

    const onEvent = (payload: OrderSseEventPayload) => {
      if (payload.userId !== auth.userId) return;
      writeSseEvent(payload);
    };

    const channel = `order:${orderId}`;
    orderEventsBus.on(channel, onEvent);

    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, 15_000);

    const serverlessPoller =
      process.env.VERCEL === '1'
        ? setInterval(() => {
            void processDueOrderJobs().catch(() => {});
          }, 3_000)
        : null;

    req.on('close', () => {
      clearInterval(heartbeat);
      if (serverlessPoller) clearInterval(serverlessPoller);
      orderEventsBus.off(channel, onEvent);
      res.end();
    });
  } catch (err) {
    next(err);
  }
});

commerceRouter.get('/preferences', async (req, res, next) => {
  try {
    const preferences = await getUserPreferences(req.userAuth!);
    res.status(200).json({ preferences });
  } catch (err) {
    next(err);
  }
});

// User-scoped conversation persistence endpoints
commerceRouter.get('/conversations', async (req, res, next) => {
  try {
    const conversations = await listConversations(req.userAuth!);
    res.status(200).json({ conversations });
  } catch (err) {
    next(err);
  }
});

commerceRouter.post('/conversations', async (req, res, next) => {
  try {
    const conversation = await createConversation(req.userAuth!, req.body);
    res.status(201).json({ conversation });
  } catch (err) {
    next(err);
  }
});

commerceRouter.get('/conversations/:id', async (req, res, next) => {
  try {
    const conversation = await getConversation(req.userAuth!, String(req.params.id));
    res.status(200).json({ conversation });
  } catch (err) {
    next(err);
  }
});

commerceRouter.post('/conversations/:id/messages', async (req, res, next) => {
  try {
    const message = await appendConversationMessage(
      req.userAuth!,
      String(req.params.id),
      req.body
    );
    res.status(201).json({ message });
  } catch (err) {
    next(err);
  }
});

commerceRouter.delete('/conversations/:id', async (req, res, next) => {
  try {
    const result = await deleteConversation(req.userAuth!, String(req.params.id));
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});

// Protected admin catalogue management routes
const adminToggleSchema = z.object({ isOpen: z.boolean() });
commerceRouter.patch(
  '/admin/restaurants/:id/availability',
  requireAdmin,
  async (req, res, next) => {
    try {
      const parsed = adminToggleSchema.parse(req.body);
      const updated = await prisma.restaurant.update({
        where: { id: String(req.params.id) },
        data: { isOpen: parsed.isOpen },
        select: { id: true, name: true, isOpen: true },
      });
      res.status(200).json({ restaurant: updated });
    } catch (err) {
      next(err);
    }
  }
);
