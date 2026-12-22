import {
  buildCookieHeader,
  bytesToBase64Url,
  bytesToHex,
  getSessionSecret,
  isGoogleOAuthConfigured,
  OAUTH_STATE_COOKIE,
  pkceChallengeS256,
  signToken,
  type AppEnv,
  type OAuthStatePayload,
} from '../../_auth';

export const onRequestGet: PagesFunction<AppEnv> = async ({ request, env }) => {
  const url = new URL(request.url);
  const secret = getSessionSecret(env);
  if (!isGoogleOAuthConfigured(env) || !secret) {
    return Response.redirect(`${url.origin}/?admin=1&auth_error=not_configured`, 302);
  }

  const state = bytesToHex(crypto.getRandomValues(new Uint8Array(24)));
  const verifier = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = await pkceChallengeS256(verifier);

  const signedStateToken = await signToken<OAuthStatePayload>(
    { state, verifier, exp: Math.floor(Date.now() / 1000) + 600 },
    secret,
  );

  const redirectUri = `${url.origin}/api/auth/google/callback`;
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });

  const isHttps = url.protocol === 'https:';
  const stateCookie = buildCookieHeader(OAUTH_STATE_COOKIE, signedStateToken, {
    maxAge: 600,
    secure: isHttps,
    httpOnly: true,
    sameSite: 'Lax',
  });

  return new Response(null, {
    status: 302,
    headers: {
      Location: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      'Set-Cookie': stateCookie,
    },
  });
};
