import { NextResponse } from 'next/server';
import type { UIMessage } from 'ai';
import { MissingProviderKeyError, streamGenieChat } from '@twiggy/agent';
import { fetchApiWithToken, getMcpServerUrl, getSessionToken } from '@/lib/server-api';

export const maxDuration = 60;

export async function POST(req: Request) {
  const token = await getSessionToken();
  if (!token) {
    return NextResponse.json(
      { error: { code: 'UNAUTHORIZED', message: 'Please sign in to chat with Genie.' } },
      { status: 401 }
    );
  }

  const body = (await req.json()) as { messages?: UIMessage[] };
  const messages = body.messages ?? [];

  const [meRes, prefRes] = await Promise.all([
    fetchApiWithToken('/api/auth/me', token),
    fetchApiWithToken('/api/preferences', token),
  ]);

  if (!meRes.ok) {
    return NextResponse.json(
      { error: { code: 'UNAUTHORIZED', message: 'Session expired. Please sign in again.' } },
      { status: 401 }
    );
  }

  const meData = (await meRes.json()) as {
    user: {
      diet: string;
      allergens: string[];
      city: string;
      budgetInr: number | null;
    };
  };
  const prefData = prefRes.ok
    ? ((await prefRes.json()) as {
        preferences: {
          favorite_restaurant_ids: string[];
          frequent_dish_ids: string[];
          preferred_cuisines: string[];
          last_order_summary: unknown;
        };
      })
    : null;

  try {
    const result = await streamGenieChat({
      bearerToken: token,
      mcpUrl: getMcpServerUrl(),
      userContext: {
        diet: meData.user.diet,
        allergens: meData.user.allergens,
        city: meData.user.city,
        budgetInr: meData.user.budgetInr,
        preferences: prefData?.preferences,
      },
      messages,
    });

    return result.toUIMessageStreamResponse();
  } catch (err) {
    if (err instanceof MissingProviderKeyError) {
      return NextResponse.json(
        {
          error: {
            code: 'MISSING_AI_KEY',
            message: err.message,
          },
        },
        { status: 503 }
      );
    }
    return NextResponse.json(
      {
        error: {
          code: 'AGENT_ERROR',
          message: err instanceof Error ? err.message : 'Failed to process Genie chat request.',
        },
      },
      { status: 500 }
    );
  }
}
