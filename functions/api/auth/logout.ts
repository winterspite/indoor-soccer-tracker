import { ADMIN_COOKIE_NAME, buildCookieHeader, type AppEnv } from '../_auth';

export const onRequestPost: PagesFunction<AppEnv> = async ({ request }) => {
  const isHttps = new URL(request.url).protocol === 'https:';
  const clearCookie = buildCookieHeader(ADMIN_COOKIE_NAME, '', {
    maxAge: 0,
    secure: isHttps,
    httpOnly: true,
    sameSite: 'Lax',
  });

  return Response.json(
    { ok: true },
    {
      headers: {
        'Set-Cookie': clearCookie,
      },
    },
  );
};
