import type { AppState, Player, PositionTag, TeamSettings } from '../types';
import { makeId } from './engine';

const STORAGE_KEY_PREFIX = 'subline_team_state_v2_';
const DEMO_STORAGE_KEY = 'subline_demo_state_v2';
const ACTIVE_SESSION_KEY = 'subline_active_mode_v2';

export interface ActiveSessionMeta {
  mode: 'welcome' | 'demo' | 'team' | 'admin';
  teamCode?: string;
}

export function generateTeamCode(): string {
  const bytes = new Uint16Array(1);
  crypto.getRandomValues(bytes);
  const num = 1000 + (bytes[0] % 9000);
  return `TEAM-${num}`;
}

export function createDefaultSettings(overrides?: Partial<TeamSettings>): TeamSettings {
  return {
    teamName: 'Indoor Squad',
    ageBracket: 'U12 / U13',
    facility: 'Indoor Soccer Arena',
    teamCode: generateTeamCode(),
    coachPin: '',
    syncEnabled: true,
    defaultConfig: {
      opponent: '',
      totalOnField: 6, // 5 field + 1 GK (adjustable for 5v5, 6v6, 7v7, 8v8)
      halfLengthMin: 20,
      shiftAlertMin: 4,
      countGkAsPlayTime: false,
    },
    ...overrides,
  };
}

export function createSampleRoster(): Player[] {
  const sample: Array<Omit<Player, 'id' | 'active'>> = [
    { name: 'Alex', number: '1', position: 'DEF', canPlayGk: true },
    { name: 'Jordan', number: '4', position: 'DEF', canPlayGk: false },
    { name: 'Sam', number: '5', position: 'DEF', canPlayGk: false },
    { name: 'Taylor', number: '7', position: 'MID', canPlayGk: false },
    { name: 'Casey', number: '8', position: 'MID', canPlayGk: true },
    { name: 'Morgan', number: '10', position: 'MID', canPlayGk: false },
    { name: 'Riley', number: '11', position: 'FWD', canPlayGk: false },
    { name: 'Avery', number: '14', position: 'FWD', canPlayGk: false },
    { name: 'Quinn', number: '16', position: 'FLEX', canPlayGk: true },
    { name: 'Jamie', number: '19', position: 'FLEX', canPlayGk: false },
    { name: 'Drew', number: '22', position: 'DEF', canPlayGk: false },
    { name: 'Skyler', number: '24', position: 'FWD', canPlayGk: false },
  ];

  return sample.map((p) => ({
    ...p,
    id: makeId('plr'),
    active: true,
  }));
}

/**
 * Parse lines like:
 *   "1 Alex DEF GK"
 *   "#7 Taylor MID"
 *   "Riley, 11, FWD"
 *   "Maya"
 */
export function parseBulkRosterText(raw: string): Player[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const players: Player[] = [];
  for (const line of lines) {
    const tokens = line
      .replace(/,/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length === 0) continue;

    let number = '';
    let position: PositionTag = 'FLEX';
    let canPlayGk = false;
    const nameParts: string[] = [];

    for (const tok of tokens) {
      const upper = tok.toUpperCase();
      if (upper === 'GK' || upper === 'KEEPER' || upper === 'GOALIE') {
        canPlayGk = true;
      } else if (upper === 'DEF' || upper === 'MID' || upper === 'FWD' || upper === 'FLEX') {
        position = upper as PositionTag;
      } else if (!number && /^#?\d{1,3}$/.test(tok)) {
        number = tok.replace('#', '');
      } else {
        nameParts.push(tok);
      }
    }

    const name = nameParts.join(' ').trim();
    if (!name) continue;
    players.push({
      id: makeId('plr'),
      name: name.slice(0, 40),
      number,
      position,
      canPlayGk,
      active: true,
    });
  }
  return players;
}

export function formatRosterToBulkText(roster: Player[]): string {
  return roster
    .map((p) => {
      const parts = [];
      if (p.number) parts.push(p.number);
      parts.push(p.name);
      if (p.position !== 'FLEX') parts.push(p.position);
      if (p.canPlayGk) parts.push('GK');
      return parts.join(' ');
    })
    .join('\n');
}

export function createDemoState(): AppState {
  return {
    version: 1,
    settings: createDefaultSettings({
      teamName: 'Demo Indoor FC',
      ageBracket: 'U12 / U13',
      facility: 'Indoor Soccer Arena',
      teamCode: 'DEMO',
      syncEnabled: false,
    }),
    roster: createSampleRoster(),
    activeGame: null,
    history: [],
    updatedAt: Date.now(),
  };
}

export function createInitialState(teamCode?: string): AppState {
  return {
    version: 1,
    settings: createDefaultSettings(teamCode ? { teamCode } : undefined),
    roster: [],
    activeGame: null,
    history: [],
    updatedAt: Date.now(),
  };
}

function hydrateState(raw: string | null, fallback: AppState): AppState {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as Partial<AppState>;
    return {
      version: 1,
      settings: {
        ...fallback.settings,
        ...parsed.settings,
        defaultConfig: {
          ...fallback.settings.defaultConfig,
          ...parsed.settings?.defaultConfig,
        },
      },
      roster: Array.isArray(parsed.roster) ? parsed.roster : fallback.roster,
      activeGame: parsed.activeGame ?? null,
      history: Array.isArray(parsed.history) ? parsed.history : [],
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return fallback;
  }
}

export function loadActiveSessionMeta(): ActiveSessionMeta {
  try {
    const raw = localStorage.getItem(ACTIVE_SESSION_KEY);
    if (!raw) return { mode: 'welcome' };
    return JSON.parse(raw) as ActiveSessionMeta;
  } catch {
    return { mode: 'welcome' };
  }
}

export function saveActiveSessionMeta(meta: ActiveSessionMeta): void {
  try {
    localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(meta));
  } catch {
    // Ignore storage errors
  }
}

export function loadDemoState(): AppState {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    return hydrateState(raw, createDemoState());
  } catch {
    return createDemoState();
  }
}

export function saveDemoState(state: AppState): void {
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

export function resetDemoState(): AppState {
  const fresh = createDemoState();
  saveDemoState(fresh);
  return fresh;
}

export function loadTeamLocalState(teamCode: string): AppState {
  try {
    const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${teamCode.toUpperCase()}`);
    return hydrateState(raw, createInitialState(teamCode.toUpperCase()));
  } catch {
    return createInitialState(teamCode.toUpperCase());
  }
}

export function saveTeamLocalState(teamCode: string, state: AppState): void {
  try {
    localStorage.setItem(`${STORAGE_KEY_PREFIX}${teamCode.toUpperCase()}`, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

export function exportStateJson(state: AppState): string {
  return JSON.stringify(state, null, 2);
}

export function parseImportedState(raw: string): AppState {
  const parsed = JSON.parse(raw) as Partial<AppState>;
  if (!parsed || !Array.isArray(parsed.roster) || !parsed.settings) {
    throw new Error('Invalid SubLine backup file.');
  }
  const defaults = createInitialState();
  return {
    version: 1,
    settings: {
      ...defaults.settings,
      ...parsed.settings,
      defaultConfig: {
        ...defaults.settings.defaultConfig,
        ...parsed.settings.defaultConfig,
      },
    },
    roster: parsed.roster,
    activeGame: parsed.activeGame ?? null,
    history: Array.isArray(parsed.history) ? parsed.history : [],
    updatedAt: Date.now(),
  };
}
