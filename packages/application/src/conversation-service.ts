import { withUserContext } from '@twiggy/database';
import { z } from 'zod';
import type { AuthContext } from './auth-service.js';
import { ForbiddenError, NotFoundError, ValidationError } from './errors.js';

const CreateConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional().default('New Order Chat'),
});

const AppendMessageSchema = z.object({
  role: z.enum(['user', 'assistant', 'system']),
  content: z.string().max(10_000),
  toolCalls: z.unknown().optional(),
});

export async function listConversations(ctx: AuthContext) {
  return withUserContext(ctx.userId, async (tx) => {
    const rows = await tx.conversation.findMany({
      where: { userId: ctx.userId },
      orderBy: { updatedAt: 'desc' },
      take: 25,
      include: {
        _count: { select: { messages: true } },
      },
    });
    return rows.map((c) => ({
      id: c.id,
      title: c.title,
      message_count: c._count.messages,
      created_at: c.createdAt.toISOString(),
      updated_at: c.updatedAt.toISOString(),
    }));
  });
}

export async function createConversation(ctx: AuthContext, rawInput: unknown = {}) {
  const parsed = CreateConversationSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new ValidationError('Invalid conversation payload.', { issues: parsed.error.issues });
  }
  return withUserContext(ctx.userId, async (tx) => {
    const created = await tx.conversation.create({
      data: { userId: ctx.userId, title: parsed.data.title },
    });
    return {
      id: created.id,
      title: created.title,
      created_at: created.createdAt.toISOString(),
      updated_at: created.updatedAt.toISOString(),
    };
  });
}

export async function getConversation(ctx: AuthContext, conversationId: string) {
  if (!z.string().uuid().safeParse(conversationId).success) {
    throw new ValidationError('Invalid conversation ID format.');
  }
  return withUserContext(ctx.userId, async (tx) => {
    const conv = await tx.conversation.findUnique({
      where: { id: conversationId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    if (!conv) {
      throw new NotFoundError('Conversation not found.');
    }
    if (conv.userId !== ctx.userId) {
      throw new ForbiddenError('You do not have permission to access this conversation.');
    }
    return {
      id: conv.id,
      title: conv.title,
      created_at: conv.createdAt.toISOString(),
      updated_at: conv.updatedAt.toISOString(),
      messages: conv.messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        tool_calls: m.toolCalls,
        created_at: m.createdAt.toISOString(),
      })),
    };
  });
}

export async function appendConversationMessage(
  ctx: AuthContext,
  conversationId: string,
  rawInput: unknown
) {
  if (!z.string().uuid().safeParse(conversationId).success) {
    throw new ValidationError('Invalid conversation ID format.');
  }
  const parsed = AppendMessageSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError('Invalid message payload.', { issues: parsed.error.issues });
  }
  return withUserContext(ctx.userId, async (tx) => {
    const conv = await tx.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, userId: true },
    });
    if (!conv) {
      throw new NotFoundError('Conversation not found.');
    }
    if (conv.userId !== ctx.userId) {
      throw new ForbiddenError('You do not have permission to modify this conversation.');
    }
    const msg = await tx.conversationMessage.create({
      data: {
        conversationId: conv.id,
        userId: ctx.userId,
        role: parsed.data.role,
        content: parsed.data.content,
        toolCalls: parsed.data.toolCalls !== undefined ? (parsed.data.toolCalls as object) : undefined,
      },
    });
    await tx.conversation.update({
      where: { id: conv.id },
      data: { updatedAt: new Date() },
    });
    return {
      id: msg.id,
      role: msg.role,
      content: msg.content,
      created_at: msg.createdAt.toISOString(),
    };
  });
}

export async function deleteConversation(ctx: AuthContext, conversationId: string) {
  if (!z.string().uuid().safeParse(conversationId).success) {
    throw new ValidationError('Invalid conversation ID format.');
  }
  return withUserContext(ctx.userId, async (tx) => {
    const conv = await tx.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, userId: true },
    });
    if (!conv) {
      throw new NotFoundError('Conversation not found.');
    }
    if (conv.userId !== ctx.userId) {
      throw new ForbiddenError('You do not have permission to delete this conversation.');
    }
    await tx.conversation.delete({ where: { id: conv.id } });
    return { deleted: true, id: conv.id };
  });
}
