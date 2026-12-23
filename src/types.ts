export type PositionTag = 'DEF' | 'MID' | 'FWD' | 'FLEX';

export type PlayerGameStatus = 'on_field' | 'gk' | 'bench' | 'penalty' | 'out';

export type SubInteractionMode = 'stage' | 'instant';

export type FieldSortMode = 'fairness' | 'shift';

export type GamePhase = 'first_half' | 'halftime' | 'second_half' | 'ended';

export interface Player {
  id: string;
  name: string;
  number: string;
  position: PositionTag;
  canPlayGk: boolean;
  active: boolean;
}

export interface GameConfig {
  opponent: string;
  totalOnField: number; // Including GK (e.g., 6 for 6v6, 7 for 7v7)
  halfLengthMin: number; // Default 20
  shiftAlertMin: number; // 0 = off, default 4
  countGkAsPlayTime: boolean; // Toggle whether GK time counts toward field-sub fairness
}

export interface PlayerGameState {
  playerId: string;
  status: PlayerGameStatus;
  fieldMs: number;
  gkMs: number;
  benchMs: number;
  penaltyMs: number;
  lastCommitGameMs: number;
  stintStartGameMs: number;
  penaltyRemainingMs: number; // Decrements while game clock runs
}

export interface StagedSwap {
  id: string;
  outPlayerId: string;
  inPlayerId: string;
}

export interface GoalEvent {
  id: string;
  team: 'us' | 'them';
  scorerId?: string;
  half: 1 | 2;
  gameMs: number;
  timestamp: number;
}

export interface AssistEvent {
  id: string;
  playerId: string;
  half: 1 | 2;
  gameMs: number;
  timestamp: number;
}

export interface UndoSnapshot {
  label: string;
  players: Record<string, PlayerGameState>;
  goals: GoalEvent[];
  assists?: AssistEvent[];
  scoreUs: number;
  scoreThem: number;
  createdAt: number;
}

export interface ActiveGame {
  id: string;
  dateIso: string;
  config: GameConfig;
  phase: GamePhase;
  // Wall-clock timing for current half
  running: boolean;
  halfStartedAt: number | null; // epoch ms when current run segment began
  halfAccumulatedMs: number; // elapsed ms in current half before halfStartedAt
  priorHalvesMs: number; // total elapsed ms from completed halves (e.g., half 1)
  // Scoreboard sync offset for display countdown (positive = arena clock has less time left)
  displayOffsetMs: number;
  scoreUs: number;
  scoreThem: number;
  goals: GoalEvent[];
  assists?: AssistEvent[];
  players: Record<string, PlayerGameState>;
  presentPlayerIds: string[];
  stagedSwaps: StagedSwap[];
  selectedBenchId: string | null;
  selectedFieldId: string | null;
  lastUndo: UndoSnapshot | null;
  updatedAt: number;
}

export interface CompletedPlayerSummary {
  playerId: string;
  name: string;
  number: string;
  position: PositionTag;
  fieldMs: number;
  gkMs: number;
  benchMs: number;
  penaltyMs: number;
  goals: number;
  assists?: number;
  attended: boolean;
}

export interface CompletedGame {
  id: string;
  dateIso: string;
  opponent: string;
  config: GameConfig;
  scoreUs: number;
  scoreThem: number;
  totalGameMs: number;
  goals: GoalEvent[];
  assists?: AssistEvent[];
  playerSummaries: CompletedPlayerSummary[];
  updatedAt: number;
}

export interface TeamSettings {
  teamName: string;
  ageBracket: string;
  facility: string;
  teamCode: string; // e.g., "TEAM-U13" for Cloudflare D1 sync
  coachPin: string; // Legacy field kept empty for schema compatibility
  syncEnabled: boolean;
  defaultConfig: GameConfig;
}

export interface AppState {
  version: number;
  settings: TeamSettings;
  roster: Player[];
  activeGame: ActiveGame | null;
  history: CompletedGame[];
  updatedAt: number;
}

export type SyncState =
  | { status: 'local'; message: string }
  | { status: 'syncing'; message: string }
  | { status: 'synced'; lastSyncedAt: number; message: string }
  | { status: 'offline'; message: string }
  | { status: 'error'; message: string };
