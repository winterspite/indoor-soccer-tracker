import {
  getSessionSecret,
  isCloudflareAccessConfigured,
  isGoogleOAuthConfigured,
  type AppEnv,
} from './_auth';
import type { RequestData } from './_middleware';

export const onRequestGet: PagesFunction<AppEnv, string, RequestData> = async ({ env }) => {
  const hasDb = Boolean(env.DB);
  let dbHealthy = false;

  if (env.DB) {
    try {
      await env.DB.prepare('SELECT 1 AS ok').first();
      dbHealthy = true;
    } catch {
      dbHealthy = false;
    }
  }

  return Response.json({
    ok: true,
    d1Bound: hasDb,
    d1Healthy: dbHealthy,
    sessionSecretConfigured: Boolean(getSessionSecret(env)),
    googleAuthConfigured: isGoogleOAuthConfigured(env),
    cloudflareAccessConfigured: isCloudflareAccessConfigured(env),
    timestamp: Date.now(),
  });
};
