import { cookies } from 'next/headers';

export const SESSION_COOKIE_NAME = 'twiggy_jwt';

export function getApiBaseUrl(): string {
  return process.env.API_BASE_URL || 'http://localhost:4000';
}

export function getMcpServerUrl(): string {
  return process.env.MCP_SERVER_URL || `${getApiBaseUrl()}/mcp`;
}

export async function getSessionToken(): Promise<string | null> {
  const cookieStore = await cookies();
  return cookieStore.get(SESSION_COOKIE_NAME)?.value ?? null;
}

export async function fetchApiWithToken(
  path: string,
  token: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(`${getApiBaseUrl()}${path}`, {
    ...init,
    headers,
    cache: 'no-store',
  });
}
