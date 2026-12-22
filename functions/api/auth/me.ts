import { isCloudflareAccessConfigured, isGoogleOAuthConfigured, type AppEnv } from '../_auth';
import type { RequestData } from '../_middleware';

export const onRequestGet: PagesFunction<AppEnv, string, RequestData> = async ({ env, data }) => {
  return Response.json({
    authenticated: Boolean(data.admin),
    isAdmin: Boolean(data.admin),
    email: data.admin?.email ?? null,
    name: data.admin?.name ?? null,
    provider: data.admin?.provider ?? null,
    googleAuthConfigured: isGoogleOAuthConfigured(env),
    cloudflareAccessConfigured: isCloudflareAccessConfigured(env),
  });
};
