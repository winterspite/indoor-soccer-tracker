import {
  createTeamAccessToken,
  getSessionSecret,
  hashPassword,
  normalizeCode,
  type AppEnv,
} from '../../_auth';
import {
  authConfigUnavailableResponse,
  dbUnavailableResponse,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  readBoundedJson,
  sanitizeRosterInput,
  type RawRosterEntry,
} from '../../_helpers';
import type { RequestData } from '../../_middleware';

interface TeamRow {
  team_code: string;
  team_name: string;
  age_bracket: string;
  facility: string;
  token_version: number;
  state_json: string;
  updated_at: number;
}

interface PatchTeamBody {
  teamName?: string;
  ageBracket?: string;
  facility?: string;
  newPassword?: string;
  roster?: RawRosterEntry[];
}

export const onRequestGet: PagesFunction<AppEnv, string, RequestData> = async ({
  params,
  env,
}) => {
  if (!env.DB) return dbUnavailableResponse();
  if (!getSessionSecret(env)) return authConfigUnavailableResponse();

  const code = normalizeCode(String(params.code ?? ''));
  const row = await env.DB.prepare(
    'SELECT team_code, team_name, age_bracket, facility, COALESCE(token_version, 1) AS token_version, state_json, updated_at FROM teams WHERE team_code = ?',
  )
    .bind(code)
    .first<TeamRow>();

  if (!row) {
    return Response.json({ error: 'Team not found.' }, { status: 404 });
  }

  const teamToken = await createTeamAccessToken(code, 'admin', row.token_version, env);
  if (!teamToken) return authConfigUnavailableResponse();

  return Response.json({
    ok: true,
    teamCode: row.team_code,
    teamToken,
    state: JSON.parse(row.state_json),
  });
};

export const onRequestPatch: PagesFunction<AppEnv, string, RequestData> = async ({
  params,
  request,
  env,
}) => {
  if (!env.DB) return dbUnavailableResponse();

  const code = normalizeCode(String(params.code ?? ''));
  const row = await env.DB.prepare(
    'SELECT team_code, team_name, age_bracket, facility, COALESCE(token_version, 1) AS token_version, state_json, updated_at FROM teams WHERE team_code = ?',
  )
    .bind(code)
    .first<TeamRow>();

  if (!row) {
    return Response.json({ error: 'Team not found.' }, { status: 404 });
  }

  const parsed = await readBoundedJson<PatchTeamBody>(request, 64_000);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const now = Date.now();
  const currentState = JSON.parse(row.state_json) as {
    settings?: Record<string, unknown>;
    roster?: unknown[];
    [key: string]: unknown;
  };

  const nextTeamName = body.teamName?.trim() ? body.teamName.trim().slice(0, 80) : row.team_name;
  const nextAgeBracket =
    body.ageBracket !== undefined ? body.ageBracket.trim().slice(0, 40) : row.age_bracket;
  const nextFacility =
    body.facility !== undefined ? body.facility.trim().slice(0, 80) : row.facility;

  const nextRoster = Array.isArray(body.roster)
    ? sanitizeRosterInput(body.roster, now)
    : currentState.roster ?? [];

  const nextState = {
    ...currentState,
    settings: {
      ...currentState.settings,
      teamName: nextTeamName,
      ageBracket: nextAgeBracket,
      facility: nextFacility,
      teamCode: code,
      coachPin: '',
    },
    roster: nextRoster,
    updatedAt: now,
  };

  const nextPassword = body.newPassword?.trim() ?? '';
  if (nextPassword.length > 0) {
    if (nextPassword.length < MIN_PASSWORD_LENGTH || nextPassword.length > MAX_PASSWORD_LENGTH) {
      return Response.json(
        {
          error: `New password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`,
        },
        { status: 400 },
      );
    }
    const nextPasswordHash = await hashPassword(nextPassword);
    // Increment token_version so all old 30-day team tokens are immediately revoked!
    await env.DB.prepare(
      `UPDATE teams
       SET team_name = ?, age_bracket = ?, facility = ?, password_hash = ?, pin_hash = NULL,
           token_version = COALESCE(token_version, 1) + 1, state_json = ?, updated_at = ?
       WHERE team_code = ?`,
    )
      .bind(
        nextTeamName,
        nextAgeBracket,
        nextFacility,
        nextPasswordHash,
        JSON.stringify(nextState),
        now,
        code,
      )
      .run();
  } else {
    await env.DB.prepare(
      `UPDATE teams
       SET team_name = ?, age_bracket = ?, facility = ?, state_json = ?, updated_at = ?
       WHERE team_code = ?`,
    )
      .bind(nextTeamName, nextAgeBracket, nextFacility, JSON.stringify(nextState), now, code)
      .run();
  }

  return Response.json({ ok: true, teamCode: code, state: nextState });
};

export const onRequestDelete: PagesFunction<AppEnv, string, RequestData> = async ({
  params,
  env,
}) => {
  if (!env.DB) return dbUnavailableResponse();
  const code = normalizeCode(String(params.code ?? ''));
  await env.DB.batch([
    env.DB.prepare('DELETE FROM game_logs WHERE team_code = ?').bind(code),
    env.DB.prepare('DELETE FROM teams WHERE team_code = ?').bind(code),
  ]);
  return Response.json({ ok: true, deleted: code });
};
