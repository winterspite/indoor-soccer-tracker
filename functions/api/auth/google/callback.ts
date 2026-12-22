import {
  buildCookieHeader,
  createAdminSessionCookie,
  getAdminEmails,
  getSessionSecret,
  isGoogleOAuthConfigured,
  OAUTH_STATE_COOKIE,
  parseCookies,
  timingSafeEqual,
  verifyToken,
  type AppEnv,
  type OAuthStatePayload,
} from '../../_auth';

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
}

interface GoogleUserInfo {
  email?: string;
  email_verified?: boolean;
  name?: string;
}

export const onRequestGet: PagesFunction<AppEnv> = async ({ request, env }) => {
  const url = new URL(request.url);
  const isHttps = url.protocol === 'https:';

  const clearStateCookie = buildCookieHeader(OAUTH_STATE_COOKIE, '', {
    maxAge: 0,
    secure: isHttps,
    httpOnly: true,
    sameSite: 'Lax',
  });

  const secret = getSessionSecret(env);
  if (!isGoogleOAuthConfigured(env) || !secret) {
    return Response.redirect(`${url.origin}/?admin=1&auth_error=not_configured`, 302);
  }

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const errorParam = url.searchParams.get('error');

  if (errorParam || !code || !state) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${url.origin}/?admin=1&auth_error=oauth_cancelled`,
        'Set-Cookie': clearStateCookie,
      },
    });
  }

  const cookies = parseCookies(request);
  const rawStateCookie = cookies[OAUTH_STATE_COOKIE];
  const statePayload = rawStateCookie
    ? await verifyToken<OAuthStatePayload>(rawStateCookie, secret)
    : null;

  const stateMatches =
    statePayload !== null &&
    timingSafeEqual(
      new TextEncoder().encode(statePayload.state),
      new TextEncoder().encode(state),
    );

  if (!statePayload || !stateMatches) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${url.origin}/?admin=1&auth_error=invalid_state`,
        'Set-Cookie': clearStateCookie,
      },
    });
  }

  // Exchange authorization code + PKCE code_verifier for Google access token
  const redirectUri = `${url.origin}/api/auth/google/callback`;
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID!,
      client_secret: env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri,
      code_verifier: statePayload.verifier,
      grant_type: 'authorization_code',
    }),
  });

  if (!tokenRes.ok) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${url.origin}/?admin=1&auth_error=token_exchange_failed`,
        'Set-Cookie': clearStateCookie,
      },
    });
  }

  const tokenData = (await tokenRes.json()) as GoogleTokenResponse;
  if (!tokenData.access_token) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${url.origin}/?admin=1&auth_error=missing_token`,
        'Set-Cookie': clearStateCookie,
      },
    });
  }

  // Verify Google user email
  const userRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!userRes.ok) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${url.origin}/?admin=1&auth_error=userinfo_failed`,
        'Set-Cookie': clearStateCookie,
      },
    });
  }

  const user = (await userRes.json()) as GoogleUserInfo;
  const email = user.email?.toLowerCase();
  const allowedAdmins = getAdminEmails(env);

  if (!email || !user.email_verified || allowedAdmins.length === 0 || !allowedAdmins.includes(email)) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${url.origin}/?admin=1&auth_error=not_admin`,
        'Set-Cookie': clearStateCookie,
      },
    });
  }

  const sessionCookie = await createAdminSessionCookie(
    { email, name: user.name },
    env,
    isHttps,
  );

  const headers = new Headers({ Location: `${url.origin}/?admin=1` });
  headers.append('Set-Cookie', clearStateCookie);
  headers.append('Set-Cookie', sessionCookie);

  return new Response(null, { status: 302, headers });
};
