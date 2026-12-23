import type { AppState, CompletedGame, Player } from '../types';

export interface AuthMeResult {
  available: boolean;
  authenticated: boolean;
  isAdmin: boolean;
  email: string | null;
  name: string | null;
  provider: 'google' | 'cloudflare-access' | null;
  googleAuthConfigured: boolean;
  cloudflareAccessConfigured: boolean;
}

export interface AdminTeamSummary {
  teamCode: string;
  teamName: string;
  ageBracket: string;
  facility: string;
  createdBy: string | null;
  hasPassword: boolean;
  playerCount: number;
  gameCount: number;
  updatedAt: number;
  createdAt: number;
}

export interface SyncPullResult {
  found: boolean;
  available: boolean;
  unauthorized?: boolean;
  remoteState?: AppState;
  error?: string;
}

export interface SyncPushResult {
  ok: boolean;
  available: boolean;
  unauthorized?: boolean;
  error?: string;
}

const TEAM_TOKENS_KEY = 'subline_team_tokens_v2';

export function normalizeTeamCode(code: string): string {
  return code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 24);
}

function loadTokenMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(TEAM_TOKENS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function getTeamToken(teamCode: string): string | null {
  const code = normalizeTeamCode(teamCode);
  return loadTokenMap()[code] ?? null;
}

export function saveTeamToken(teamCode: string, token: string): void {
  const code = normalizeTeamCode(teamCode);
  if (!code || !token) return;
  try {
    const map = loadTokenMap();
    map[code] = token;
    localStorage.setItem(TEAM_TOKENS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage issues
  }
}

export function clearTeamToken(teamCode: string): void {
  const code = normalizeTeamCode(teamCode);
  try {
    const map = loadTokenMap();
    delete map[code];
    localStorage.setItem(TEAM_TOKENS_KEY, JSON.stringify(map));
  } catch {
    // Ignore
  }
}

/** Merge local and remote states safely without losing completed games. */
export function mergeStates(local: AppState, remote: AppState): AppState {
  const localCode = normalizeTeamCode(local.settings?.teamCode ?? '');
  const remoteCode = normalizeTeamCode(remote.settings?.teamCode ?? '');

  // Never merge an uninitialized placeholder or a different team's state (e.g. DEMO) over remote
  if (local.updatedAt <= 0 || (localCode && remoteCode && localCode !== remoteCode)) {
    return {
      ...remote,
      version: 1,
      history: [...remote.history].toSorted(
        (a, b) => new Date(b.dateIso).getTime() - new Date(a.dateIso).getTime(),
      ),
    };
  }

  const historyMap = new Map<string, CompletedGame>();
  for (const g of remote.history) historyMap.set(g.id, g);
  for (const g of local.history) {
    const existing = historyMap.get(g.id);
    if (!existing || g.updatedAt >= existing.updatedAt) {
      historyMap.set(g.id, g);
    }
  }
  const mergedHistory = Array.from(historyMap.values()).toSorted(
    (a, b) => new Date(b.dateIso).getTime() - new Date(a.dateIso).getTime(),
  );

  const useRemotePrimary = remote.updatedAt >= local.updatedAt;
  const activeGame =
    local.activeGame && remote.activeGame
      ? remote.activeGame.updatedAt > local.activeGame.updatedAt
        ? remote.activeGame
        : local.activeGame
      : useRemotePrimary
        ? remote.activeGame
        : local.activeGame;

  return {
    version: 1,
    settings: useRemotePrimary ? remote.settings : local.settings,
    roster: useRemotePrimary
      ? remote.roster
      : local.roster.length > 0
        ? local.roster
        : remote.roster,
    activeGame,
    history: mergedHistory,
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
  };
}

export async function fetchAuthMe(): Promise<AuthMeResult> {
  try {
    const res = await fetch('/api/auth/me', { credentials: 'include' });
    const ct = res.headers.get('content-type') ?? '';
    if (!res.ok || !ct.includes('application/json')) {
      return {
        available: false,
        authenticated: false,
        isAdmin: false,
        email: null,
        name: null,
        provider: null,
        googleAuthConfigured: false,
        cloudflareAccessConfigured: false,
      };
    }
    const data = (await res.json()) as Partial<AuthMeResult>;
    return {
      available: true,
      authenticated: Boolean(data.authenticated),
      isAdmin: Boolean(data.isAdmin),
      email: data.email ?? null,
      name: data.name ?? null,
      provider: data.provider ?? null,
      googleAuthConfigured: Boolean(data.googleAuthConfigured),
      cloudflareAccessConfigured: Boolean(data.cloudflareAccessConfigured),
    };
  } catch {
    return {
      available: false,
      authenticated: false,
      isAdmin: false,
      email: null,
      name: null,
      provider: null,
      googleAuthConfigured: false,
      cloudflareAccessConfigured: false,
    };
  }
}

export async function logoutAdmin(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
  } catch {
    // Ignore offline errors
  }
}

export async function unlockTeamWithPassword(
  teamCode: string,
  password: string,
): Promise<{
  ok: boolean;
  available: boolean;
  teamToken?: string;
  state?: AppState;
  error?: string;
}> {
  const code = normalizeTeamCode(teamCode);
  if (!code) return { ok: false, available: true, error: 'Enter a Team Code.' };

  try {
    const res = await fetch(`/api/teams/${encodeURIComponent(code)}/unlock`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) {
      return {
        ok: false,
        available: false,
        error: 'Cloudflare backend not running locally — try Demo Mode or deploy to Cloudflare Pages.',
      };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      teamToken?: string;
      state?: AppState;
      error?: string;
    };
    if (!res.ok || !data.teamToken || !data.state) {
      return { ok: false, available: true, error: data.error ?? 'Could not unlock team.' };
    }
    saveTeamToken(code, data.teamToken);
    return { ok: true, available: true, teamToken: data.teamToken, state: data.state };
  } catch {
    return {
      ok: false,
      available: false,
      error: 'Unable to reach server. Check your connection or use Demo Mode.',
    };
  }
}

export async function pullTeamState(teamCode: string): Promise<SyncPullResult> {
  const code = normalizeTeamCode(teamCode);
  if (!code) return { found: false, available: false, error: 'Missing team code' };

  const token = getTeamToken(code);
  try {
    const res = await fetch(`/api/teams/${encodeURIComponent(code)}`, {
      method: 'GET',
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });

    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) {
      return { found: false, available: false };
    }

    if (res.status === 404) return { found: false, available: true };
    if (res.status === 503) {
      return { found: false, available: false, error: 'Cloudflare D1 not bound yet' };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        found: false,
        available: true,
        unauthorized: true,
        error: 'Team session expired — re-enter team password.',
      };
    }
    if (!res.ok) {
      return { found: false, available: true, error: `Sync failed (${res.status})` };
    }

    const payload = (await res.json()) as { state?: AppState };
    if (!payload.state) return { found: false, available: true };
    return { found: true, available: true, remoteState: payload.state };
  } catch {
    return { found: false, available: false, error: 'Offline — working from local device' };
  }
}

export async function pushTeamState(state: AppState): Promise<SyncPushResult> {
  const code = normalizeTeamCode(state.settings.teamCode);
  if (!code || !state.settings.syncEnabled) {
    return { ok: false, available: false };
  }

  const token = getTeamToken(code);
  try {
    const res = await fetch(`/api/teams/${encodeURIComponent(code)}`, {
      method: 'PUT',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        teamName: state.settings.teamName,
        state,
      }),
    });

    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) {
      return { ok: false, available: false };
    }

    if (res.status === 503) {
      return { ok: false, available: false, error: 'D1 database not configured' };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        available: true,
        unauthorized: true,
        error: 'Team session expired — unlock team again.',
      };
    }
    if (!res.ok) {
      const payload = (await res.json()) as { error?: string };
      return { ok: false, available: true, error: payload.error ?? `Sync error (${res.status})` };
    }

    return { ok: true, available: true };
  } catch {
    return { ok: false, available: false, error: 'Offline — saved locally' };
  }
}

// ======================================================
// Admin API client (Google OAuth / CF Access backed)
// ======================================================

export async function adminListTeams(): Promise<{
  ok: boolean;
  teams: AdminTeamSummary[];
  error?: string;
}> {
  try {
    const res = await fetch('/api/admin/teams', { credentials: 'include' });
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) {
      return { ok: false, teams: [], error: 'Admin API requires Cloudflare Pages Functions + D1.' };
    }
    const data = (await res.json()) as { teams?: AdminTeamSummary[]; error?: string };
    if (!res.ok) return { ok: false, teams: [], error: data.error ?? 'Failed to load teams.' };
    return { ok: true, teams: data.teams ?? [] };
  } catch {
    return { ok: false, teams: [], error: 'Unable to reach Admin API.' };
  }
}

export async function adminCreateTeam(params: {
  teamName: string;
  teamCode: string;
  ageBracket: string;
  facility: string;
  password: string;
  roster: Player[];
}): Promise<{ ok: boolean; team?: AdminTeamSummary; error?: string }> {
  try {
    const res = await fetch('/api/admin/teams', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) {
      return { ok: false, error: 'Admin API requires Cloudflare Pages Functions + D1.' };
    }
    const data = (await res.json()) as { ok?: boolean; team?: AdminTeamSummary; error?: string };
    if (!res.ok) return { ok: false, error: data.error ?? 'Could not create team.' };
    return { ok: true, team: data.team };
  } catch {
    return { ok: false, error: 'Network error creating team.' };
  }
}

export async function adminGetTeam(teamCode: string): Promise<{
  ok: boolean;
  teamToken?: string;
  state?: AppState;
  error?: string;
}> {
  try {
    const res = await fetch(`/api/admin/teams/${encodeURIComponent(normalizeTeamCode(teamCode))}`, {
      credentials: 'include',
    });
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) {
      return { ok: false, error: 'Admin API unavailable.' };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      teamToken?: string;
      state?: AppState;
      error?: string;
    };
    if (!res.ok) return { ok: false, error: data.error ?? 'Could not open team.' };
    if (data.teamToken) saveTeamToken(teamCode, data.teamToken);
    return { ok: true, teamToken: data.teamToken, state: data.state };
  } catch {
    return { ok: false, error: 'Network error loading team.' };
  }
}

export async function adminUpdateTeam(
  teamCode: string,
  patch: {
    teamName?: string;
    ageBracket?: string;
    facility?: string;
    newPassword?: string;
    roster?: Player[];
  },
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`/api/admin/teams/${encodeURIComponent(normalizeTeamCode(teamCode))}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) return { ok: false, error: 'Admin API unavailable.' };
    const data = (await res.json()) as { error?: string };
    if (!res.ok) return { ok: false, error: data.error ?? 'Failed to update team.' };
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error updating team.' };
  }
}

export async function adminDeleteTeam(teamCode: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`/api/admin/teams/${encodeURIComponent(normalizeTeamCode(teamCode))}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (!res.ok) return { ok: false, error: 'Failed to delete team.' };
    clearTeamToken(teamCode);
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error deleting team.' };
  }
}
