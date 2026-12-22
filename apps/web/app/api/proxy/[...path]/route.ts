import { NextRequest, NextResponse } from 'next/server';
import { fetchApiWithToken, getSessionToken } from '@/lib/server-api';

const ALLOWED_PREFIXES = new Set([
  'profile',
  'restaurants',
  'cart',
  'orders',
  'preferences',
  'conversations',
]);

async function handleProxy(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  const token = await getSessionToken();
  if (!token) {
    return NextResponse.json(
      { error: { code: 'UNAUTHORIZED', message: 'Please sign in first.' } },
      { status: 401 }
    );
  }

  const { path } = await context.params;
  if (!path.length || !ALLOWED_PREFIXES.has(path[0] ?? '')) {
    return NextResponse.json(
      { error: { code: 'FORBIDDEN', message: 'Endpoint not allowed via proxy.' } },
      { status: 403 }
    );
  }

  const search = req.nextUrl.search;
  const upstreamPath = `/api/${path.join('/')}${search}`;
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const body = hasBody ? await req.text() : undefined;

  const upstream = await fetchApiWithToken(upstreamPath, token, {
    method: req.method,
    body,
  });

  const text = await upstream.text();
  return new NextResponse(text, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json',
    },
  });
}

export const GET = handleProxy;
export const POST = handleProxy;
export const PATCH = handleProxy;
export const DELETE = handleProxy;
