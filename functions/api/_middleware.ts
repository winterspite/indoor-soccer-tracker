import { getAuthenticatedAdmin, type AppEnv } from './_auth';

export interface RequestData extends Record<string, unknown> {
  admin: { email: string; name?: string; provider: 'google' | 'cloudflare-access' } | null;
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isSameOriginMutation(request: Request, url: URL): boolean {
  const secFetchSite = request.headers.get('Sec-Fetch-Site');
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }

  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) {
    return false;
  }

  // Browser fetch/XHR mutations send Origin or Sec-Fetch-Site; reject mismatched Referer as fallback
  const referer = request.headers.get('Referer');
  if (!origin && referer) {
    try {
      if (new URL(referer).origin !== url.origin) return false;
    } catch {
      return false;
    }
  }

  return true;
}

export const onRequest: PagesFunction<AppEnv, string, RequestData> = async (context) => {
  const { request, env, next, data } = context;
  const url = new URL(request.url);

  // Defense-in-depth CSRF check on all state-mutating API calls
  if (MUTATING_METHODS.has(request.method) && !isSameOriginMutation(request, url)) {
    return Response.json(
      { error: 'Cross-origin request rejected.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  data.admin = await getAuthenticatedAdmin(request, env);

  // Strict fail-closed gate on all /api/admin/* endpoints
  if (url.pathname.startsWith('/api/admin') && !data.admin) {
    return Response.json(
      { error: 'Admin Google sign-in required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const response = await next();
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    return response;
  } catch {
    return Response.json(
      { error: 'Internal server error.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
};
