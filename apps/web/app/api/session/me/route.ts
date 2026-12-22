import { NextResponse } from 'next/server';
import { fetchApiWithToken, getSessionToken, SESSION_COOKIE_NAME } from '@/lib/server-api';

export async function GET() {
  const token = await getSessionToken();
  if (!token) {
    return NextResponse.json({ user: null }, { status: 401 });
  }
  const upstream = await fetchApiWithToken('/api/auth/me', token);
  if (!upstream.ok) {
    const res = NextResponse.json({ user: null }, { status: upstream.status });
    if (upstream.status === 401) res.cookies.delete(SESSION_COOKIE_NAME);
    return res;
  }
  const data = await upstream.json();
  return NextResponse.json(data, { status: 200 });
}
