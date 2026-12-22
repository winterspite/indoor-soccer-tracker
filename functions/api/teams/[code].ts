import {
  normalizeCode,
  verifyTeamAccessToken,
  type AppEnv,
} from '../_auth';
import {
  dbUnavailableResponse,
  MAX_HISTORY_SIZE,
  MAX_ROSTER_SIZE,
  readBoundedJson,
} from '../_helpers';
import type { RequestData } from '../_middleware';

interface TeamRow {
  team_code: string;
  team_name: string;
  token_version: number;
  state_json: string;
  updated_at: number;
}

interface PutBody {
  teamName?: string;
  state?: {
    settings?: Record<string, unknown>;
    roster?: unknown[];
    history?: Array<{
      id: string;
      opponent: string;
      dateIso: string;
      scoreUs: number;
      scoreThem: number;
      totalGameMs: number;
      updatedAt: number;
    }>;
    updatedAt?: number;
  };
}

const UNIFORM_AUTH_ERROR = { error: 'Team authorization required.', requiresTeamAuth: true };

async function authorizeTeamRequest(
  request: Request,
  code: string,
  tokenVersion: number,
  env: AppEnv,
  data: RequestData,
): Promise<boolean> {
  if (data.admin) return true;
  const authHeader = request.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  const session = await verifyTeamAccessToken(token, code, tokenVersion, env);
  return Boolean(session);
}

export const onRequestGet: PagesFunction<AppEnv, string, RequestData> = async ({
  params,
  request,
  env,
  data,
}) => {
  if (!env.DB) return dbUnavailableResponse();

  const code = normalizeCode(String(params.code ?? ''));
  if (!code) {
    return Response.json({ error: 'Invalid team code.' }, { status: 400 });
  }

  const row = await env.DB.prepare(
    'SELECT team_code, team_name, COALESCE(token_version, 1) AS token_version, state_json, updated_at FROM teams WHERE team_code = ?',
  )
    .bind(code)
    .first<TeamRow>();

  // Uniform 401 prevents team code enumeration
  if (!row || !(await authorizeTeamRequest(request, code, row.token_version, env, data))) {
    return Response.json(UNIFORM_AUTH_ERROR, { status: 401 });
  }

  return Response.json({
    teamCode: row.team_code,
    teamName: row.team_name,
    updatedAt: row.updated_at,
    state: JSON.parse(row.state_json),
  });
};

export const onRequestPut: PagesFunction<AppEnv, string, RequestData> = async ({
  params,
  request,
  env,
  data,
}) => {
  if (!env.DB) return dbUnavailableResponse();

  const code = normalizeCode(String(params.code ?? ''));
  if (!code) {
    return Response.json({ error: 'Invalid team code.' }, { status: 400 });
  }

  const existing = await env.DB.prepare(
    'SELECT team_code, COALESCE(token_version, 1) AS token_version FROM teams WHERE team_code = ?',
  )
    .bind(code)
    .first<{ team_code: string; token_version: number }>();

  // Uniform 401 prevents team code enumeration
  if (!existing || !(await authorizeTeamRequest(request, code, existing.token_version, env, data))) {
    return Response.json(UNIFORM_AUTH_ERROR, { status: 401 });
  }

  const parsed = await readBoundedJson<PutBody>(request, 512_000);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  if (!body?.state || typeof body.state !== 'object') {
    return Response.json({ error: 'Missing state object.' }, { status: 400 });
  }

  if (Array.isArray(body.state.roster) && body.state.roster.length > MAX_ROSTER_SIZE) {
    return Response.json(
      { error: `Roster cannot exceed ${MAX_ROSTER_SIZE} players.` },
      { status: 400 },
    );
  }

  const now = Date.now();
  const teamName = String(body.teamName ?? 'Indoor Squad').trim().slice(0, 80) || 'Indoor Squad';
  const boundedHistory = Array.isArray(body.state.history)
    ? body.state.history.slice(0, MAX_HISTORY_SIZE)
    : [];

  // Lock teamCode and strip any client-side secret fields
  const sanitizedState = {
    ...body.state,
    settings: body.state.settings
      ? {
          ...body.state.settings,
          teamName,
          teamCode: code,
          coachPin: '',
        }
      : undefined,
    history: boundedHistory,
    updatedAt: typeof body.state.updatedAt === 'number' ? body.state.updatedAt : now,
  };

  const stateJson = JSON.stringify(sanitizedState);
  if (stateJson.length > 512_000) {
    return Response.json({ error: 'Team state payload too large.' }, { status: 413 });
  }

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `UPDATE teams
       SET team_name = ?, state_json = ?, updated_at = ?
       WHERE team_code = ?`,
    ).bind(teamName, stateJson, sanitizedState.updatedAt, code),
  ];

  for (const g of boundedHistory.slice(0, 100)) {
    if (!g?.id) continue;
    statements.push(
      env.DB.prepare(
        `INSERT INTO game_logs
          (game_id, team_code, opponent, date_iso, score_us, score_them, total_game_ms, summary_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(game_id) DO UPDATE SET
          opponent = excluded.opponent,
          score_us = excluded.score_us,
          score_them = excluded.score_them,
          total_game_ms = excluded.total_game_ms,
          summary_json = excluded.summary_json,
          updated_at = excluded.updated_at
         WHERE game_logs.team_code = excluded.team_code`,
      ).bind(
        String(g.id).slice(0, 64),
        code,
        String(g.opponent ?? 'Opponent').slice(0, 80),
        String(g.dateIso ?? new Date(now).toISOString()).slice(0, 40),
        Number(g.scoreUs ?? 0),
        Number(g.scoreThem ?? 0),
        Number(g.totalGameMs ?? 0),
        JSON.stringify(g),
        Number(g.updatedAt ?? now),
      ),
    );
  }

  await env.DB.batch(statements);

  return Response.json({
    ok: true,
    teamCode: code,
    updatedAt: sanitizedState.updatedAt,
  });
};
