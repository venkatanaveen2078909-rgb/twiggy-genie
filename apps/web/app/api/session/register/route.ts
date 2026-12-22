import { NextResponse } from 'next/server';
import { getApiBaseUrl, SESSION_COOKIE_NAME } from '@/lib/server-api';

export async function POST(req: Request) {
  const body = await req.json();
  const upstream = await fetch(`${getApiBaseUrl()}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const data = await upstream.json();
  if (!upstream.ok) {
    return NextResponse.json(data, { status: upstream.status });
  }

  const res = NextResponse.json({ user: data.user }, { status: 201 });
  res.cookies.set(SESSION_COOKIE_NAME, data.token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}
