import type {
  AppState,
  AssistEvent,
  CompletedGame,
  CompletedPlayerSummary,
  GoalEvent,
  Player,
  PositionTag,
  TeamSettings,
} from '../types';
import { makeId } from './engine';

const STORAGE_KEY_PREFIX = 'subline_team_state_v2_';
const DEMO_STORAGE_KEY = 'subline_demo_state_v3';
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

interface DemoGameSeed {
  daysAgo: number;
  opponent: string;
  scoreThem: number;
  absentNames: string[];
  gkMinutes: Record<string, number>;
  fieldMinutes: Record<string, number>;
  goals: Record<string, number>;
  assists: Record<string, number>;
}

const DEMO_GAME_SEEDS: DemoGameSeed[] = [
  {
    daysAgo: 2,
    opponent: 'Metro Strikers',
    scoreThem: 2,
    absentNames: ['Skyler'],
    gkMinutes: { Alex: 20, Casey: 20 },
    fieldMinutes: {
      Alex: 10,
      Casey: 10,
      Jordan: 21,
      Sam: 20,
      Taylor: 21,
      Morgan: 20,
      Riley: 20,
      Avery: 20,
      Quinn: 19,
      Jamie: 19,
      Drew: 20,
    },
    goals: { Riley: 2, Taylor: 1, Avery: 1 },
    assists: { Morgan: 2, Casey: 1, Alex: 1 },
  },
  {
    daysAgo: 9,
    opponent: 'River City FC',
    scoreThem: 3,
    absentNames: ['Drew'],
    gkMinutes: { Alex: 20, Quinn: 20 },
    fieldMinutes: {
      Alex: 10,
      Quinn: 10,
      Jordan: 20,
      Sam: 20,
      Taylor: 20,
      Casey: 21,
      Morgan: 20,
      Riley: 20,
      Avery: 20,
      Jamie: 20,
      Skyler: 19,
    },
    goals: { Avery: 1, Morgan: 1, Skyler: 1 },
    assists: { Riley: 1, Taylor: 1 },
  },
  {
    daysAgo: 16,
    opponent: 'Northside United',
    scoreThem: 1,
    absentNames: [],
    gkMinutes: { Alex: 20, Casey: 20 },
    fieldMinutes: {
      Alex: 8,
      Casey: 8,
      Jordan: 19,
      Sam: 19,
      Taylor: 18,
      Morgan: 19,
      Riley: 19,
      Avery: 18,
      Quinn: 18,
      Jamie: 18,
      Drew: 18,
      Skyler: 18,
    },
    goals: { Riley: 2, Casey: 1, Sam: 1, Quinn: 1 },
    assists: { Taylor: 2, Avery: 1, Jordan: 1 },
  },
];

export function createSampleDemoHistory(roster: Player[], now = Date.now()): CompletedGame[] {
  const totalGameMs = 40 * 60 * 1000;
  const minMs = 60 * 1000;

  return DEMO_GAME_SEEDS.map((seed, idx) => {
    const gameTime = now - seed.daysAgo * 24 * 60 * 60 * 1000;
    const absent = new Set(seed.absentNames);
    const goalEvents: GoalEvent[] = [];
    const assistEvents: AssistEvent[] = [];
    const summaries: CompletedPlayerSummary[] = [];
    let scoreUs = 0;

    for (const p of roster) {
      if (absent.has(p.name)) continue;
      const gkMs = (seed.gkMinutes[p.name] ?? 0) * minMs;
      const fieldMs = (seed.fieldMinutes[p.name] ?? 18) * minMs;
      const benchMs = Math.max(0, totalGameMs - fieldMs - gkMs);
      const goals = seed.goals[p.name] ?? 0;
      const assists = seed.assists[p.name] ?? 0;
      scoreUs += goals;

      for (let g = 0; g < goals; g++) {
        goalEvents.push({
          id: `demo_g_${idx}_${p.number}_${g}`,
          team: 'us',
          scorerId: p.id,
          half: g % 2 === 0 ? 1 : 2,
          gameMs: (8 + g * 12) * minMs,
          timestamp: gameTime,
        });
      }
      for (let a = 0; a < assists; a++) {
        assistEvents.push({
          id: `demo_a_${idx}_${p.number}_${a}`,
          playerId: p.id,
          half: a % 2 === 0 ? 1 : 2,
          gameMs: (8 + a * 12) * minMs,
          timestamp: gameTime,
        });
      }

      summaries.push({
        playerId: p.id,
        name: p.name,
        number: p.number,
        position: p.position,
        fieldMs,
        gkMs,
        benchMs,
        penaltyMs: 0,
        goals,
        assists,
        attended: true,
      });
    }

    for (let o = 0; o < seed.scoreThem; o++) {
      goalEvents.push({
        id: `demo_opp_${idx}_${o}`,
        team: 'them',
        half: o % 2 === 0 ? 1 : 2,
        gameMs: (11 + o * 10) * minMs,
        timestamp: gameTime,
      });
    }

    summaries.sort((a, b) => b.fieldMs + b.gkMs - (a.fieldMs + a.gkMs));

    return {
      id: `demo_game_${idx + 1}`,
      dateIso: new Date(gameTime).toISOString(),
      opponent: seed.opponent,
      config: {
        opponent: seed.opponent,
        totalOnField: 6,
        halfLengthMin: 20,
        shiftAlertMin: 4,
        countGkAsPlayTime: false,
      },
      scoreUs,
      scoreThem: seed.scoreThem,
      totalGameMs,
      goals: goalEvents,
      assists: assistEvents,
      playerSummaries: summaries,
      updatedAt: gameTime,
    };
  });
}

/**
 * Parse lines like:
 *   "1 Alex DEF GK"
 *   "#7 Taylor MID"
 *   "12. Riley - FWD"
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
    const cleaned = line
      .replace(/^[-•*]+\s*/, '')
      .replace(/,/g, ' ')
      .replace(/\s+[-–—]\s+/g, ' ');
    const tokens = cleaned.split(/\s+/).filter(Boolean);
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
      } else if (!number && /^#?\d{1,3}[.)]?$/.test(tok)) {
        number = tok.replace(/[#.)]/g, '');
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
  const now = Date.now();
  const roster = createSampleRoster();
  return {
    version: 1,
    settings: createDefaultSettings({
      teamName: 'Demo Indoor FC',
      ageBracket: 'U12 / U13',
      facility: 'Indoor Soccer Arena',
      teamCode: 'DEMO',
      syncEnabled: false,
    }),
    roster,
    activeGame: null,
    history: createSampleDemoHistory(roster, now),
    updatedAt: now,
  };
}

export function createInitialState(teamCode?: string): AppState {
  return {
    version: 1,
    settings: createDefaultSettings(teamCode ? { teamCode } : undefined),
    roster: [],
    activeGame: null,
    history: [],
    // Uninitialized placeholder must never outrank a real synced team state in D1
    updatedAt: 0,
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
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : fallback.updatedAt,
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

export function loadTeamLocalStateIfExists(teamCode: string): AppState | null {
  try {
    const code = teamCode.toUpperCase();
    const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${code}`);
    if (!raw) return null;
    return hydrateState(raw, createInitialState(code));
  } catch {
    return null;
  }
}

export function loadTeamLocalState(teamCode: string): AppState {
  const code = teamCode.toUpperCase();
  return loadTeamLocalStateIfExists(code) ?? createInitialState(code);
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
