import { hashPassword, normalizeCode, type AppEnv } from '../../_auth';
import {
  dbUnavailableResponse,
  DEFAULT_FACILITY,
  generateSecureTeamCode,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  readBoundedJson,
  sanitizeRosterInput,
  type RawRosterEntry,
} from '../../_helpers';
import type { RequestData } from '../../_middleware';

interface TeamSummaryRow {
  team_code: string;
  team_name: string;
  age_bracket: string;
  facility: string;
  created_by: string | null;
  password_hash: string | null;
  pin_hash: string | null;
  state_json: string;
  updated_at: number;
  created_at: number;
}

interface CreateTeamBody {
  teamCode?: string;
  teamName?: string;
  ageBracket?: string;
  facility?: string;
  password?: string;
  roster?: RawRosterEntry[];
}

export const onRequestGet: PagesFunction<AppEnv, string, RequestData> = async ({ env }) => {
  if (!env.DB) return dbUnavailableResponse();

  const rows = await env.DB.prepare(
    `SELECT team_code, team_name, age_bracket, facility, created_by, password_hash, pin_hash, state_json, updated_at, created_at
     FROM teams
     ORDER BY updated_at DESC`,
  ).all<TeamSummaryRow>();

  const teams = (rows.results ?? []).map((row) => {
    let playerCount = 0;
    let gameCount = 0;
    try {
      const parsed = JSON.parse(row.state_json) as { roster?: unknown[]; history?: unknown[] };
      playerCount = Array.isArray(parsed.roster) ? parsed.roster.length : 0;
      gameCount = Array.isArray(parsed.history) ? parsed.history.length : 0;
    } catch {
      // Ignore parse issue on summary
    }
    return {
      teamCode: row.team_code,
      teamName: row.team_name,
      ageBracket: row.age_bracket || '',
      facility: row.facility || DEFAULT_FACILITY,
      createdBy: row.created_by,
      hasPassword: Boolean(row.password_hash || row.pin_hash),
      playerCount,
      gameCount,
      updatedAt: row.updated_at,
      createdAt: row.created_at,
    };
  });

  return Response.json({ teams });
};

export const onRequestPost: PagesFunction<AppEnv, string, RequestData> = async ({
  request,
  env,
  data,
}) => {
  if (!env.DB) return dbUnavailableResponse();

  const parsed = await readBoundedJson<CreateTeamBody>(request, 64_000);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const teamName = String(body.teamName ?? '').trim().slice(0, 80);
  const teamCode = body.teamCode?.trim()
    ? normalizeCode(body.teamCode)
    : generateSecureTeamCode(teamName);
  const password = String(body.password ?? '').trim();
  const ageBracket = String(body.ageBracket ?? 'U12 / U13').trim().slice(0, 40);
  const facility = String(body.facility ?? DEFAULT_FACILITY).trim().slice(0, 80) || DEFAULT_FACILITY;

  if (!teamName) {
    return Response.json({ error: 'Team name is required.' }, { status: 400 });
  }
  if (!teamCode || teamCode.length < 3) {
    return Response.json({ error: 'Team code must be at least 3 letters/numbers.' }, { status: 400 });
  }
  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    return Response.json(
      {
        error: `Team password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`,
      },
      { status: 400 },
    );
  }

  const existing = await env.DB.prepare('SELECT team_code FROM teams WHERE team_code = ?')
    .bind(teamCode)
    .first();
  if (existing) {
    return Response.json(
      { error: `Team code "${teamCode}" already exists. Choose another code.` },
      { status: 409 },
    );
  }

  const now = Date.now();
  const sanitizedRoster = sanitizeRosterInput(body.roster, now);

  const initialState = {
    version: 1,
    settings: {
      teamName,
      ageBracket,
      facility,
      teamCode,
      coachPin: '',
      syncEnabled: true,
      defaultConfig: {
        opponent: '',
        totalOnField: 6,
        halfLengthMin: 20,
        shiftAlertMin: 4,
        countGkAsPlayTime: false,
      },
    },
    roster: sanitizedRoster,
    activeGame: null,
    history: [],
    updatedAt: now,
  };

  const passwordHash = await hashPassword(password);

  await env.DB.prepare(
    `INSERT INTO teams
      (team_code, team_name, age_bracket, facility, created_by, password_hash, pin_hash, token_version, state_json, updated_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?, ?, ?)`,
  )
    .bind(
      teamCode,
      teamName,
      ageBracket,
      facility,
      data.admin?.email ?? 'admin',
      passwordHash,
      JSON.stringify(initialState),
      now,
      now,
    )
    .run();

  return Response.json(
    {
      ok: true,
      team: {
        teamCode,
        teamName,
        ageBracket,
        facility,
        playerCount: sanitizedRoster.length,
        gameCount: 0,
        hasPassword: true,
        updatedAt: now,
      },
      state: initialState,
    },
    { status: 201 },
  );
};
