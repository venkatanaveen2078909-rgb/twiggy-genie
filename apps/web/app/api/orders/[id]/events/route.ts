import { NextRequest, NextResponse } from 'next/server';
import { getApiBaseUrl, getSessionToken } from '@/lib/server-api';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const token = await getSessionToken();
  if (!token) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await context.params;
  const lastEventId = req.headers.get('last-event-id');
  const upstreamHeaders: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'text/event-stream',
  };
  if (lastEventId) {
    upstreamHeaders['Last-Event-ID'] = lastEventId;
  }

  const upstream = await fetch(
    `${getApiBaseUrl()}/api/orders/${encodeURIComponent(id)}/events`,
    {
      headers: upstreamHeaders,
      cache: 'no-store',
    }
  );

  if (!upstream.ok || !upstream.body) {
    return NextResponse.json(
      { error: 'Failed to subscribe to order events' },
      { status: upstream.status }
    );
  }

  return new NextResponse(upstream.body, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
