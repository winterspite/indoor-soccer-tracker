import {
  checkUnlockRateLimit,
  clearUnlockFailures,
  createTeamAccessToken,
  getSessionSecret,
  normalizeCode,
  recordUnlockFailure,
  verifyPassword,
  type AppEnv,
} from '../../_auth';
import {
  authConfigUnavailableResponse,
  dbUnavailableResponse,
  MAX_PASSWORD_LENGTH,
  readBoundedJson,
} from '../../_helpers';
import type { RequestData } from '../../_middleware';

interface TeamRow {
  team_code: string;
  team_name: string;
  password_hash: string | null;
  pin_hash: string | null;
  token_version: number;
  state_json: string;
  updated_at: number;
}

const INVALID_CREDENTIALS = { error: 'Invalid team code or password.' };

export const onRequestPost: PagesFunction<AppEnv, string, RequestData> = async ({
  params,
  request,
  env,
  data,
}) => {
  if (!env.DB) return dbUnavailableResponse();
  if (!getSessionSecret(env)) return authConfigUnavailableResponse();

  const code = normalizeCode(String(params.code ?? ''));
  if (!code || code.length < 3) {
    return Response.json(INVALID_CREDENTIALS, { status: 401 });
  }

  const clientIp =
    request.headers.get('CF-Connecting-IP') ??
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ??
    'unknown';

  // Enforce sliding-window brute-force rate limit (skipped for authenticated Admin)
  const rate = data.admin
    ? { allowed: true, retryAfterSec: 0, keyHash: '' }
    : await checkUnlockRateLimit(env.DB, clientIp, code);

  if (!rate.allowed) {
    return Response.json(
      { error: 'Too many attempts. Please wait a few minutes and try again.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(rate.retryAfterSec),
        },
      },
    );
  }

  let password = '';
  if (!data.admin) {
    const parsed = await readBoundedJson<{ password?: string }>(request, 4_096);
    if (!parsed.ok) {
      return Response.json(INVALID_CREDENTIALS, { status: 401 });
    }
    password = String(parsed.data.password ?? '').trim();
    if (!password || password.length > MAX_PASSWORD_LENGTH) {
      return Response.json(INVALID_CREDENTIALS, { status: 401 });
    }
  }

  const row = await env.DB.prepare(
    'SELECT team_code, team_name, password_hash, pin_hash, COALESCE(token_version, 1) AS token_version, state_json, updated_at FROM teams WHERE team_code = ?',
  )
    .bind(code)
    .first<TeamRow>();

  if (!data.admin) {
    const storedHash = row ? row.password_hash || row.pin_hash : null;
    // Runs dummy PBKDF2 when row is null to equalize response timing & avoid code enumeration
    const valid = await verifyPassword(password, storedHash, code);
    if (!row || !valid) {
      await recordUnlockFailure(env.DB, rate.keyHash);
      return Response.json(INVALID_CREDENTIALS, { status: 401 });
    }
    await clearUnlockFailures(env.DB, rate.keyHash);
  } else if (!row) {
    return Response.json({ error: 'Team not found.' }, { status: 404 });
  }

  const teamToken = await createTeamAccessToken(
    code,
    data.admin ? 'admin' : 'team',
    row.token_version,
    env,
  );
  if (!teamToken) return authConfigUnavailableResponse();

  return Response.json({
    ok: true,
    teamCode: row.team_code,
    teamName: row.team_name,
    teamToken,
    state: JSON.parse(row.state_json),
  });
};
