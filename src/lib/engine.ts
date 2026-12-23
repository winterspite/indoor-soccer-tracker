import type {
  ActiveGame,
  CompletedGame,
  CompletedPlayerSummary,
  FieldSortMode,
  GameConfig,
  Player,
  PlayerGameState,
  PlayerGameStatus,
  PositionTag,
  StagedSwap,
  UndoSnapshot,
} from '../types';

export const BLUE_CARD_MS = 2 * 60 * 1000;

export function makeId(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/** Elapsed milliseconds in the current half (wall-clock safe across phone locks). */
export function getElapsedHalfMs(game: ActiveGame, now: number): number {
  const runningDelta =
    game.running && game.halfStartedAt !== null ? Math.max(0, now - game.halfStartedAt) : 0;
  return game.halfAccumulatedMs + runningDelta;
}

/** Total monotonic game milliseconds across both halves (drives player timers). */
export function getTotalGameMs(game: ActiveGame, now: number): number {
  return game.priorHalvesMs + getElapsedHalfMs(game, now);
}

/** Display countdown remaining in the current half, including coach sync nudges. */
export function getRemainingHalfMs(game: ActiveGame, now: number): number {
  const halfLen = game.config.halfLengthMin * 60 * 1000;
  const elapsedDisplay = getElapsedHalfMs(game, now) + game.displayOffsetMs;
  return Math.max(0, halfLen - elapsedDisplay);
}

export function isHalfExpired(game: ActiveGame, now: number): boolean {
  if (game.phase !== 'first_half' && game.phase !== 'second_half') return false;
  return getRemainingHalfMs(game, now) <= 0;
}

export interface LivePlayerStats {
  playerId: string;
  status: PlayerGameStatus;
  fieldMs: number;
  gkMs: number;
  benchMs: number;
  penaltyMs: number;
  effectivePlayMs: number;
  currentStintMs: number;
  penaltyRemainingMs: number;
}

/** Compute live up-to-the-millisecond stats for a player without mutating state. */
export function getLivePlayerStats(
  ps: PlayerGameState,
  game: ActiveGame,
  now: number,
): LivePlayerStats {
  const currentGameMs = getTotalGameMs(game, now);
  const lastCommit = ps.lastCommitGameMs ?? ps.stintStartGameMs;
  const delta = Math.max(0, currentGameMs - lastCommit);

  let fieldMs = ps.fieldMs;
  let gkMs = ps.gkMs;
  let benchMs = ps.benchMs;
  let penaltyMs = ps.penaltyMs;
  let penaltyRemainingMs = ps.penaltyRemainingMs;

  if (ps.status === 'on_field') {
    fieldMs += delta;
  } else if (ps.status === 'gk') {
    gkMs += delta;
  } else if (ps.status === 'bench') {
    benchMs += delta;
  } else if (ps.status === 'penalty') {
    penaltyMs += delta;
    penaltyRemainingMs = Math.max(0, ps.penaltyRemainingMs - delta);
  }

  const effectivePlayMs = game.config.countGkAsPlayTime ? fieldMs + gkMs : fieldMs;
  const currentStintMs =
    ps.status === 'out' ? 0 : Math.max(0, currentGameMs - ps.stintStartGameMs);

  return {
    playerId: ps.playerId,
    status: ps.status,
    fieldMs,
    gkMs,
    benchMs,
    penaltyMs,
    effectivePlayMs,
    currentStintMs,
    penaltyRemainingMs,
  };
}

/** Snapshot all running timers at `now` before a state transition without resetting active stints. */
export function commitPlayerClocks(game: ActiveGame, now: number): ActiveGame {
  const halfElapsed = getElapsedHalfMs(game, now);
  const currentGameMs = game.priorHalvesMs + halfElapsed;
  const nextPlayers: Record<string, PlayerGameState> = {};

  for (const [id, ps] of Object.entries(game.players)) {
    const live = getLivePlayerStats(ps, game, now);
    nextPlayers[id] = {
      ...ps,
      fieldMs: live.fieldMs,
      gkMs: live.gkMs,
      benchMs: live.benchMs,
      penaltyMs: live.penaltyMs,
      penaltyRemainingMs: live.penaltyRemainingMs,
      lastCommitGameMs: currentGameMs,
    };
  }

  return {
    ...game,
    halfAccumulatedMs: halfElapsed,
    halfStartedAt: game.running ? now : null,
    players: nextPlayers,
    updatedAt: now,
  };
}

export function createActiveGame(params: {
  config: GameConfig;
  presentPlayerIds: string[];
  starterFieldIds: string[];
  starterGkId: string | null;
  allPlayers: Player[];
  now: number;
}): ActiveGame {
  const { config, presentPlayerIds, starterFieldIds, starterGkId, allPlayers, now } = params;
  const presentSet = new Set(presentPlayerIds);
  const fieldSet = new Set(starterFieldIds);

  const players: Record<string, PlayerGameState> = {};
  for (const p of allPlayers) {
    if (!p.active && !presentSet.has(p.id)) continue;
    let status: PlayerGameStatus = 'out';
    if (presentSet.has(p.id)) {
      if (starterGkId === p.id) {
        status = 'gk';
      } else if (fieldSet.has(p.id)) {
        status = 'on_field';
      } else {
        status = 'bench';
      }
    }
    players[p.id] = {
      playerId: p.id,
      status,
      fieldMs: 0,
      gkMs: 0,
      benchMs: 0,
      penaltyMs: 0,
      lastCommitGameMs: 0,
      stintStartGameMs: 0,
      penaltyRemainingMs: 0,
    };
  }

  return {
    id: makeId('game'),
    dateIso: new Date(now).toISOString(),
    config: { ...config },
    phase: 'first_half',
    running: false,
    halfStartedAt: null,
    halfAccumulatedMs: 0,
    priorHalvesMs: 0,
    displayOffsetMs: 0,
    scoreUs: 0,
    scoreThem: 0,
    goals: [],
    assists: [],
    players,
    presentPlayerIds: [...presentPlayerIds],
    stagedSwaps: [],
    selectedBenchId: null,
    selectedFieldId: null,
    lastUndo: null,
    updatedAt: now,
  };
}

function makeUndoSnapshot(game: ActiveGame, label: string, now: number): UndoSnapshot {
  const playersCopy: Record<string, PlayerGameState> = {};
  for (const [id, ps] of Object.entries(game.players)) {
    playersCopy[id] = { ...ps };
  }
  return {
    label,
    players: playersCopy,
    goals: [...game.goals],
    assists: [...(game.assists ?? [])],
    scoreUs: game.scoreUs,
    scoreThem: game.scoreThem,
    createdAt: now,
  };
}

export function toggleGameClock(game: ActiveGame, now: number): ActiveGame {
  if (game.phase === 'ended' || game.phase === 'halftime') return game;
  if (game.running) {
    const committed = commitPlayerClocks(game, now);
    return {
      ...committed,
      running: false,
      halfStartedAt: null,
      updatedAt: now,
    };
  }
  return {
    ...game,
    running: true,
    halfStartedAt: now,
    updatedAt: now,
  };
}

/** Adjust displayed countdown clock by deltaSeconds (+10s adds 10s to remaining clock). */
export function nudgeRemainingClock(game: ActiveGame, deltaSeconds: number, now: number): ActiveGame {
  const halfLen = game.config.halfLengthMin * 60 * 1000;
  const elapsed = getElapsedHalfMs(game, now);
  // remaining = halfLen - (elapsed + displayOffsetMs)
  // To increase remaining by deltaSeconds, decrease displayOffsetMs by deltaSeconds * 1000
  const nextOffset = game.displayOffsetMs - deltaSeconds * 1000;
  const clampedRemaining = Math.min(halfLen, Math.max(0, halfLen - (elapsed + nextOffset)));
  const finalOffset = halfLen - clampedRemaining - elapsed;
  return {
    ...game,
    displayOffsetMs: finalOffset,
    updatedAt: now,
  };
}

/** Set exact remaining clock time in seconds (e.g., to match arena scoreboard). */
export function setExactRemainingSeconds(
  game: ActiveGame,
  remainingSec: number,
  now: number,
): ActiveGame {
  const halfLen = game.config.halfLengthMin * 60 * 1000;
  const clampedMs = Math.min(halfLen, Math.max(0, remainingSec * 1000));
  const elapsed = getElapsedHalfMs(game, now);
  return {
    ...game,
    displayOffsetMs: halfLen - clampedMs - elapsed,
    updatedAt: now,
  };
}

export function enterHalftime(game: ActiveGame, now: number): ActiveGame {
  const committed = commitPlayerClocks(game, now);
  return {
    ...committed,
    phase: 'halftime',
    running: false,
    halfStartedAt: null,
    stagedSwaps: [],
    selectedBenchId: null,
    selectedFieldId: null,
    updatedAt: now,
  };
}

export function startSecondHalf(
  game: ActiveGame,
  starterFieldIds: string[],
  starterGkId: string | null,
  now: number,
): ActiveGame {
  const committed = commitPlayerClocks(game, now);
  const priorHalvesMs = committed.priorHalvesMs + committed.halfAccumulatedMs;
  const fieldSet = new Set(starterFieldIds);

  const nextPlayers: Record<string, PlayerGameState> = {};
  for (const [id, ps] of Object.entries(committed.players)) {
    if (ps.status === 'out') {
      nextPlayers[id] = { ...ps, stintStartGameMs: priorHalvesMs };
      continue;
    }
    let nextStatus: PlayerGameStatus = 'bench';
    if (starterGkId === id) {
      nextStatus = 'gk';
    } else if (fieldSet.has(id)) {
      nextStatus = 'on_field';
    }
    nextPlayers[id] = {
      ...ps,
      status: nextStatus,
      stintStartGameMs: priorHalvesMs,
      penaltyRemainingMs: 0,
    };
  }

  return {
    ...committed,
    phase: 'second_half',
    running: false,
    halfStartedAt: null,
    halfAccumulatedMs: 0,
    priorHalvesMs,
    displayOffsetMs: 0,
    players: nextPlayers,
    stagedSwaps: [],
    selectedBenchId: null,
    selectedFieldId: null,
    lastUndo: null,
    updatedAt: now,
  };
}

/** Execute all staged swap pairs atomically. */
export function executeStagedSwaps(
  game: ActiveGame,
  rosterMap: Record<string, Player>,
  now: number,
): ActiveGame {
  if (game.stagedSwaps.length === 0) return game;
  const committed = commitPlayerClocks(game, now);
  const currentGameMs = getTotalGameMs(committed, now);
  const undo = makeUndoSnapshot(
    committed,
    game.stagedSwaps.length === 1
      ? `Subbed ${rosterMap[game.stagedSwaps[0].inPlayerId]?.name ?? 'Player'} for ${rosterMap[game.stagedSwaps[0].outPlayerId]?.name ?? 'Player'}`
      : `Executed ${game.stagedSwaps.length} subs`,
    now,
  );

  const nextPlayers = { ...committed.players };
  for (const swap of committed.stagedSwaps) {
    const outPs = nextPlayers[swap.outPlayerId];
    const inPs = nextPlayers[swap.inPlayerId];
    if (!outPs || !inPs) continue;
    nextPlayers[swap.outPlayerId] = {
      ...outPs,
      status: 'bench',
      stintStartGameMs: currentGameMs,
    };
    nextPlayers[swap.inPlayerId] = {
      ...inPs,
      status: 'on_field',
      stintStartGameMs: currentGameMs,
    };
  }

  return {
    ...committed,
    players: nextPlayers,
    stagedSwaps: [],
    selectedBenchId: null,
    selectedFieldId: null,
    lastUndo: undo,
    updatedAt: now,
  };
}

/** Execute free-form batch substitutions (any set of field->bench and bench->field moves) atomically. */
export function executeBatchSubs(
  game: ActiveGame,
  outPlayerIds: string[],
  inPlayerIds: string[],
  rosterMap: Record<string, Player>,
  now: number,
): ActiveGame {
  const validOut = Array.from(new Set(outPlayerIds)).filter(
    (id) => game.players[id]?.status === 'on_field',
  );
  const validIn = Array.from(new Set(inPlayerIds)).filter(
    (id) => game.players[id]?.status === 'bench',
  );
  if (validOut.length === 0 && validIn.length === 0) return game;

  const committed = commitPlayerClocks(game, now);
  const currentGameMs = getTotalGameMs(committed, now);

  let label: string;
  if (validOut.length === 1 && validIn.length === 1) {
    label = `Subbed ${rosterMap[validIn[0]]?.name ?? 'Player'} for ${rosterMap[validOut[0]]?.name ?? 'Player'}`;
  } else if (validOut.length === validIn.length) {
    label = `Made ${validOut.length} subs`;
  } else if (validOut.length === 0) {
    label =
      validIn.length === 1
        ? `Put ${rosterMap[validIn[0]]?.name ?? 'Player'} on field`
        : `Put ${validIn.length} players on field`;
  } else if (validIn.length === 0) {
    label =
      validOut.length === 1
        ? `Pulled ${rosterMap[validOut[0]]?.name ?? 'Player'} to bench`
        : `Pulled ${validOut.length} players to bench`;
  } else {
    label = `Subbed ${validOut.length} off, ${validIn.length} on`;
  }

  const undo = makeUndoSnapshot(committed, label, now);
  const nextPlayers = { ...committed.players };

  for (const id of validOut) {
    nextPlayers[id] = {
      ...nextPlayers[id],
      status: 'bench',
      stintStartGameMs: currentGameMs,
    };
  }
  for (const id of validIn) {
    nextPlayers[id] = {
      ...nextPlayers[id],
      status: 'on_field',
      stintStartGameMs: currentGameMs,
    };
  }

  return {
    ...committed,
    players: nextPlayers,
    stagedSwaps: [],
    selectedBenchId: null,
    selectedFieldId: null,
    lastUndo: undo,
    updatedAt: now,
  };
}

/** Instant 1-tap swap of two players (bench <-> field) or single player toggle. */
export function instantSwapPair(
  game: ActiveGame,
  outPlayerId: string,
  inPlayerId: string,
  rosterMap: Record<string, Player>,
  now: number,
): ActiveGame {
  const committed = commitPlayerClocks(game, now);
  const currentGameMs = getTotalGameMs(committed, now);
  const outPs = committed.players[outPlayerId];
  const inPs = committed.players[inPlayerId];
  if (!outPs || !inPs) return game;

  const undo = makeUndoSnapshot(
    committed,
    `Swapped ${rosterMap[inPlayerId]?.name ?? 'Player'} in for ${rosterMap[outPlayerId]?.name ?? 'Player'}`,
    now,
  );

  return {
    ...committed,
    players: {
      ...committed.players,
      [outPlayerId]: { ...outPs, status: 'bench', stintStartGameMs: currentGameMs },
      [inPlayerId]: { ...inPs, status: 'on_field', stintStartGameMs: currentGameMs },
    },
    stagedSwaps: committed.stagedSwaps.filter(
      (s) =>
        s.outPlayerId !== outPlayerId &&
        s.inPlayerId !== inPlayerId &&
        s.outPlayerId !== inPlayerId &&
        s.inPlayerId !== outPlayerId,
    ),
    selectedBenchId: null,
    selectedFieldId: null,
    lastUndo: undo,
    updatedAt: now,
  };
}

/** Move a single player directly to a new status (e.g. instant on/off, mark out/injured, check in late). */
export function movePlayerStatus(
  game: ActiveGame,
  playerId: string,
  newStatus: PlayerGameStatus,
  rosterMap: Record<string, Player>,
  now: number,
): ActiveGame {
  const committed = commitPlayerClocks(game, now);
  const currentGameMs = getTotalGameMs(committed, now);
  const ps = committed.players[playerId];
  if (!ps || ps.status === newStatus) return game;

  const playerName = rosterMap[playerId]?.name ?? 'Player';
  const actionLabel =
    newStatus === 'on_field'
      ? `Put ${playerName} on field`
      : newStatus === 'bench'
        ? ps.status === 'out'
          ? `Checked in ${playerName}`
          : `Pulled ${playerName} to bench`
        : newStatus === 'out'
          ? `Marked ${playerName} out`
          : newStatus === 'penalty'
            ? `2:00 blue card for ${playerName}`
            : `Set ${playerName} as GK`;

  const undo = makeUndoSnapshot(committed, actionLabel, now);

  const presentSet = new Set(committed.presentPlayerIds);
  if (newStatus !== 'out') presentSet.add(playerId);

  return {
    ...committed,
    presentPlayerIds: Array.from(presentSet),
    players: {
      ...committed.players,
      [playerId]: {
        ...ps,
        status: newStatus,
        stintStartGameMs: currentGameMs,
        penaltyRemainingMs: newStatus === 'penalty' ? BLUE_CARD_MS : 0,
      },
    },
    stagedSwaps: committed.stagedSwaps.filter(
      (s) => s.outPlayerId !== playerId && s.inPlayerId !== playerId,
    ),
    selectedBenchId: committed.selectedBenchId === playerId ? null : committed.selectedBenchId,
    selectedFieldId: committed.selectedFieldId === playerId ? null : committed.selectedFieldId,
    lastUndo: undo,
    updatedAt: now,
  };
}

/** Swap current Goalkeeper with another player (from bench or on_field). */
export function swapGoalkeeper(
  game: ActiveGame,
  newGkId: string,
  oldGkDestination: 'bench' | 'on_field',
  rosterMap: Record<string, Player>,
  now: number,
): ActiveGame {
  const committed = commitPlayerClocks(game, now);
  const currentGameMs = getTotalGameMs(committed, now);
  const newGk = committed.players[newGkId];
  if (!newGk) return game;

  const currentGk = Object.values(committed.players).find((p) => p.status === 'gk');
  if (currentGk?.playerId === newGkId) return game;

  const undo = makeUndoSnapshot(
    committed,
    `Set ${rosterMap[newGkId]?.name ?? 'Player'} as GK`,
    now,
  );

  const nextPlayers = { ...committed.players };
  if (currentGk) {
    nextPlayers[currentGk.playerId] = {
      ...currentGk,
      status: oldGkDestination,
      stintStartGameMs: currentGameMs,
    };
  }
  nextPlayers[newGkId] = {
    ...newGk,
    status: 'gk',
    stintStartGameMs: currentGameMs,
    penaltyRemainingMs: 0,
  };

  return {
    ...committed,
    players: nextPlayers,
    stagedSwaps: committed.stagedSwaps.filter(
      (s) =>
        s.outPlayerId !== newGkId &&
        s.inPlayerId !== newGkId &&
        s.outPlayerId !== currentGk?.playerId &&
        s.inPlayerId !== currentGk?.playerId,
    ),
    selectedBenchId: null,
    selectedFieldId: null,
    lastUndo: undo,
    updatedAt: now,
  };
}

export function recordGoal(
  game: ActiveGame,
  team: 'us' | 'them',
  scorerId: string | undefined,
  rosterMap: Record<string, Player>,
  now: number,
): ActiveGame {
  const undo = makeUndoSnapshot(
    game,
    team === 'us'
      ? `Goal for us${scorerId ? ` (${rosterMap[scorerId]?.name ?? ''})` : ''}`
      : 'Goal for opponent',
    now,
  );
  const goal = {
    id: makeId('goal'),
    team,
    scorerId,
    half: (game.phase === 'second_half' ? 2 : 1) as 1 | 2,
    gameMs: getTotalGameMs(game, now),
    timestamp: now,
  };
  return {
    ...game,
    scoreUs: team === 'us' ? game.scoreUs + 1 : game.scoreUs,
    scoreThem: team === 'them' ? game.scoreThem + 1 : game.scoreThem,
    goals: [...game.goals, goal],
    lastUndo: undo,
    updatedAt: now,
  };
}

export function recordAssist(
  game: ActiveGame,
  playerId: string,
  rosterMap: Record<string, Player>,
  now: number,
): ActiveGame {
  const name = rosterMap[playerId]?.name ?? 'Player';
  const undo = makeUndoSnapshot(game, `Assist (${name})`, now);
  const assist = {
    id: makeId('ast'),
    playerId,
    half: (game.phase === 'second_half' ? 2 : 1) as 1 | 2,
    gameMs: getTotalGameMs(game, now),
    timestamp: now,
  };
  return {
    ...game,
    assists: [...(game.assists ?? []), assist],
    lastUndo: undo,
    updatedAt: now,
  };
}

export function removeLastPlayerGoal(
  game: ActiveGame,
  playerId: string,
  rosterMap: Record<string, Player>,
  now: number,
): ActiveGame {
  let targetIdx = -1;
  for (let i = game.goals.length - 1; i >= 0; i--) {
    if (game.goals[i].team === 'us' && game.goals[i].scorerId === playerId) {
      targetIdx = i;
      break;
    }
  }
  if (targetIdx === -1) return game;

  const name = rosterMap[playerId]?.name ?? 'Player';
  const undo = makeUndoSnapshot(game, `Removed goal (${name})`, now);
  const nextGoals = game.goals.filter((_, idx) => idx !== targetIdx);
  return {
    ...game,
    scoreUs: Math.max(0, game.scoreUs - 1),
    goals: nextGoals,
    lastUndo: undo,
    updatedAt: now,
  };
}

export function removeLastPlayerAssist(
  game: ActiveGame,
  playerId: string,
  rosterMap: Record<string, Player>,
  now: number,
): ActiveGame {
  const assists = game.assists ?? [];
  let targetIdx = -1;
  for (let i = assists.length - 1; i >= 0; i--) {
    if (assists[i].playerId === playerId) {
      targetIdx = i;
      break;
    }
  }
  if (targetIdx === -1) return game;

  const name = rosterMap[playerId]?.name ?? 'Player';
  const undo = makeUndoSnapshot(game, `Removed assist (${name})`, now);
  const nextAssists = assists.filter((_, idx) => idx !== targetIdx);
  return {
    ...game,
    assists: nextAssists,
    lastUndo: undo,
    updatedAt: now,
  };
}

/** Tally per-player goals and assists for a match (DRY helper shared by live UI and finalize). */
export function getPlayerMatchStats(game: Pick<ActiveGame, 'goals' | 'assists'>): {
  goalsByPlayer: Record<string, number>;
  assistsByPlayer: Record<string, number>;
} {
  const goalsByPlayer: Record<string, number> = {};
  for (const g of game.goals) {
    if (g.team === 'us' && g.scorerId) {
      goalsByPlayer[g.scorerId] = (goalsByPlayer[g.scorerId] ?? 0) + 1;
    }
  }
  const assistsByPlayer: Record<string, number> = {};
  for (const a of game.assists ?? []) {
    if (a.playerId) {
      assistsByPlayer[a.playerId] = (assistsByPlayer[a.playerId] ?? 0) + 1;
    }
  }
  return { goalsByPlayer, assistsByPlayer };
}

export function applyUndo(game: ActiveGame, now: number): ActiveGame {
  if (!game.lastUndo) return game;
  const committed = commitPlayerClocks(game, now);
  const currentGameMs = getTotalGameMs(committed, now);
  const restoredPlayers: Record<string, PlayerGameState> = {};

  for (const [id, ps] of Object.entries(game.lastUndo.players)) {
    restoredPlayers[id] = {
      ...ps,
      stintStartGameMs: Math.min(ps.stintStartGameMs, currentGameMs),
    };
  }

  return {
    ...committed,
    players: restoredPlayers,
    goals: [...game.lastUndo.goals],
    assists: [...(game.lastUndo.assists ?? game.assists ?? [])],
    scoreUs: game.lastUndo.scoreUs,
    scoreThem: game.lastUndo.scoreThem,
    stagedSwaps: [],
    selectedBenchId: null,
    selectedFieldId: null,
    lastUndo: null,
    updatedAt: now,
  };
}

/** Sort ON FIELD players (excluding GK): top = highest priority to sub off. */
export function sortOnFieldPlayers(
  game: ActiveGame,
  now: number,
  sortMode: FieldSortMode,
): LivePlayerStats[] {
  const list = Object.values(game.players)
    .filter((ps) => ps.status === 'on_field')
    .map((ps) => getLivePlayerStats(ps, game, now));

  const alertMs = game.config.shiftAlertMin > 0 ? game.config.shiftAlertMin * 60 * 1000 : Infinity;

  return list.toSorted((a, b) => {
    if (sortMode === 'shift') {
      if (b.currentStintMs !== a.currentStintMs) return b.currentStintMs - a.currentStintMs;
      return b.effectivePlayMs - a.effectivePlayMs;
    }
    // Fairness mode: overdue shifts (> alertMs) bubble to top, then highest effectivePlayMs, then longest shift
    const aOver = a.currentStintMs >= alertMs ? 1 : 0;
    const bOver = b.currentStintMs >= alertMs ? 1 : 0;
    if (bOver !== aOver) return bOver - aOver;
    if (b.effectivePlayMs !== a.effectivePlayMs) return b.effectivePlayMs - a.effectivePlayMs;
    return b.currentStintMs - a.currentStintMs;
  });
}

/** Sort BENCH players: top = highest priority to sub IN next (least total time, then longest bench wait). */
export function sortBenchPlayers(game: ActiveGame, now: number): LivePlayerStats[] {
  const list = Object.values(game.players)
    .filter((ps) => ps.status === 'bench')
    .map((ps) => getLivePlayerStats(ps, game, now));

  return list.toSorted((a, b) => {
    if (a.effectivePlayMs !== b.effectivePlayMs) return a.effectivePlayMs - b.effectivePlayMs;
    return b.currentStintMs - a.currentStintMs;
  });
}

/** Average effective playing time among active/present players (for +/- fairness delta). */
export function getTeamAverageEffectiveMs(game: ActiveGame, now: number): number {
  const active = Object.values(game.players).filter((ps) => ps.status !== 'out');
  if (active.length === 0) return 0;
  const total = active.reduce((sum, ps) => sum + getLivePlayerStats(ps, game, now).effectivePlayMs, 0);
  return total / active.length;
}

/** Auto-pair top N bench players with top N outgoing field players, preferring position match on ties. */
export function suggestSwapPairs(
  game: ActiveGame,
  rosterMap: Record<string, Player>,
  now: number,
  count: number,
  sortMode: FieldSortMode,
): StagedSwap[] {
  const alreadyStagedOut = new Set(game.stagedSwaps.map((s) => s.outPlayerId));
  const alreadyStagedIn = new Set(game.stagedSwaps.map((s) => s.inPlayerId));

  const fieldCandidates = sortOnFieldPlayers(game, now, sortMode).filter(
    (s) => !alreadyStagedOut.has(s.playerId),
  );
  const benchCandidates = sortBenchPlayers(game, now).filter(
    (s) => !alreadyStagedIn.has(s.playerId),
  );

  const pairs: StagedSwap[] = [];
  const remainingField = [...fieldCandidates];

  for (let i = 0; i < Math.min(count, benchCandidates.length, fieldCandidates.length); i++) {
    const incoming = benchCandidates[i];
    const inPos = rosterMap[incoming.playerId]?.position ?? 'FLEX';

    // Prefer same position among top 2 field candidates if within 45s of each other
    let chosenIdx = 0;
    if (inPos !== 'FLEX' && remainingField.length > 1) {
      const top = remainingField[0];
      const matchIdx = remainingField.findIndex((cand, idx) => {
        if (idx > 2) return false;
        const pos = rosterMap[cand.playerId]?.position;
        return pos === inPos && Math.abs(top.effectivePlayMs - cand.effectivePlayMs) <= 45_000;
      });
      if (matchIdx !== -1) chosenIdx = matchIdx;
    }

    const outgoing = remainingField.splice(chosenIdx, 1)[0];
    pairs.push({
      id: makeId('swap'),
      outPlayerId: outgoing.playerId,
      inPlayerId: incoming.playerId,
    });
  }

  return pairs;
}

/** Count positions currently on field (excluding GK), plus preview after pending or staged subs. */
export function getPositionBalance(
  game: ActiveGame,
  rosterMap: Record<string, Player>,
  pendingOutIds?: string[],
  pendingInIds?: string[],
): {
  counts: Record<PositionTag, number>;
  afterStaged: Record<PositionTag, number>;
  zeroDefWarning: boolean;
} {
  const counts: Record<PositionTag, number> = { DEF: 0, MID: 0, FWD: 0, FLEX: 0 };
  const afterStaged: Record<PositionTag, number> = { DEF: 0, MID: 0, FWD: 0, FLEX: 0 };

  const stagedOut = new Set([
    ...game.stagedSwaps.map((s) => s.outPlayerId),
    ...(pendingOutIds ?? []),
  ]);
  const stagedIn = new Set([
    ...game.stagedSwaps.map((s) => s.inPlayerId),
    ...(pendingInIds ?? []),
  ]);

  let hasAnyDefOnRoster = false;
  for (const ps of Object.values(game.players)) {
    if (ps.status === 'out') continue;
    const pos = rosterMap[ps.playerId]?.position ?? 'FLEX';
    if (pos === 'DEF') hasAnyDefOnRoster = true;

    if (ps.status === 'on_field') {
      counts[pos]++;
      if (!stagedOut.has(ps.playerId)) afterStaged[pos]++;
    } else if (stagedIn.has(ps.playerId)) {
      afterStaged[pos]++;
    }
  }

  const hasPendingSubs = stagedOut.size > 0 || stagedIn.size > 0;
  const zeroDefWarning =
    hasAnyDefOnRoster && hasPendingSubs && counts.DEF > 0 && afterStaged.DEF === 0;

  return { counts, afterStaged, zeroDefWarning };
}

/** Convert active game into an archived CompletedGame record. */
export function finalizeGame(
  game: ActiveGame,
  rosterMap: Record<string, Player>,
  now: number,
): CompletedGame {
  const committed = commitPlayerClocks(game, now);
  const totalGameMs = getTotalGameMs(committed, now);
  const presentSet = new Set(committed.presentPlayerIds);

  const { goalsByPlayer, assistsByPlayer } = getPlayerMatchStats(committed);

  const playerSummaries: CompletedPlayerSummary[] = Object.values(committed.players)
    .filter((ps) => presentSet.has(ps.playerId) || ps.fieldMs > 0 || ps.gkMs > 0)
    .map((ps) => {
      const p = rosterMap[ps.playerId];
      return {
        playerId: ps.playerId,
        name: p?.name ?? 'Unknown',
        number: p?.number ?? '',
        position: p?.position ?? 'FLEX',
        fieldMs: ps.fieldMs,
        gkMs: ps.gkMs,
        benchMs: ps.benchMs,
        penaltyMs: ps.penaltyMs,
        goals: goalsByPlayer[ps.playerId] ?? 0,
        assists: assistsByPlayer[ps.playerId] ?? 0,
        attended: presentSet.has(ps.playerId),
      };
    })
    .toSorted((a, b) => b.fieldMs + b.gkMs - (a.fieldMs + a.gkMs));

  return {
    id: committed.id,
    dateIso: committed.dateIso,
    opponent: committed.config.opponent.trim() || 'Opponent',
    config: { ...committed.config },
    scoreUs: committed.scoreUs,
    scoreThem: committed.scoreThem,
    totalGameMs,
    goals: [...committed.goals],
    assists: [...(committed.assists ?? [])],
    playerSummaries,
    updatedAt: now,
  };
}

export interface SeasonPlayerStats {
  playerId: string;
  name: string;
  number: string;
  position: PositionTag;
  gamesAttended: number;
  totalFieldMs: number;
  totalGkMs: number;
  totalBenchMs: number;
  totalGoals: number;
  totalAssists: number;
  totalPoints: number;
  avgFieldMsPerGame: number;
}

export interface SeasonOverview {
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  goalsFor: number;
  goalsAgainst: number;
  totalAssists: number;
}

export function computeSeasonOverview(history: CompletedGame[]): SeasonOverview {
  let wins = 0;
  let losses = 0;
  let draws = 0;
  let goalsFor = 0;
  let goalsAgainst = 0;
  let totalAssists = 0;

  for (const g of history) {
    goalsFor += g.scoreUs;
    goalsAgainst += g.scoreThem;
    if (g.scoreUs > g.scoreThem) wins += 1;
    else if (g.scoreUs < g.scoreThem) losses += 1;
    else draws += 1;

    totalAssists += g.playerSummaries.reduce((sum, ps) => sum + (ps.assists ?? 0), 0);
  }

  return {
    gamesPlayed: history.length,
    wins,
    losses,
    draws,
    goalsFor,
    goalsAgainst,
    totalAssists,
  };
}

export function computeSeasonTotals(
  roster: Player[],
  history: CompletedGame[],
): SeasonPlayerStats[] {
  const statsMap: Record<string, SeasonPlayerStats> = {};
  for (const p of roster) {
    statsMap[p.id] = {
      playerId: p.id,
      name: p.name,
      number: p.number,
      position: p.position,
      gamesAttended: 0,
      totalFieldMs: 0,
      totalGkMs: 0,
      totalBenchMs: 0,
      totalGoals: 0,
      totalAssists: 0,
      totalPoints: 0,
      avgFieldMsPerGame: 0,
    };
  }

  for (const game of history) {
    for (const ps of game.playerSummaries) {
      if (!ps.attended) continue;
      if (!statsMap[ps.playerId]) {
        statsMap[ps.playerId] = {
          playerId: ps.playerId,
          name: ps.name,
          number: ps.number,
          position: ps.position,
          gamesAttended: 0,
          totalFieldMs: 0,
          totalGkMs: 0,
          totalBenchMs: 0,
          totalGoals: 0,
          totalAssists: 0,
          totalPoints: 0,
          avgFieldMsPerGame: 0,
        };
      }
      const entry = statsMap[ps.playerId];
      entry.gamesAttended += 1;
      entry.totalFieldMs += ps.fieldMs;
      entry.totalGkMs += ps.gkMs;
      entry.totalBenchMs += ps.benchMs;
      entry.totalGoals += ps.goals ?? 0;
      entry.totalAssists += ps.assists ?? 0;
    }
  }

  return Object.values(statsMap)
    .map((s) => ({
      ...s,
      totalPoints: s.totalGoals + s.totalAssists,
      avgFieldMsPerGame: s.gamesAttended > 0 ? s.totalFieldMs / s.gamesAttended : 0,
    }))
    .toSorted((a, b) => a.avgFieldMsPerGame - b.avgFieldMsPerGame);
}

/** Pick balanced starting field lineup favoring players with lower season average field minutes. */
export function pickBalancedStarters(
  presentIds: string[],
  roster: Player[],
  history: CompletedGame[],
  fieldSpots: number,
  gkId: string | null,
): string[] {
  const season = computeSeasonTotals(roster, history);
  const avgMap = new Map(season.map((s) => [s.playerId, s.avgFieldMsPerGame]));
  const candidates = presentIds
    .filter((id) => id !== gkId)
    .toSorted((a, b) => (avgMap.get(a) ?? 0) - (avgMap.get(b) ?? 0));
  return candidates.slice(0, Math.max(0, fieldSpots));
}

export function formatMmSs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, '0')}`;
}

export function formatSignedDelta(deltaMs: number): string {
  const absSec = Math.round(Math.abs(deltaMs) / 1000);
  if (absSec < 5) return 'Avg';
  const sign = deltaMs >= 0 ? '+' : '-';
  const min = Math.floor(absSec / 60);
  const sec = absSec % 60;
  if (min === 0) return `${sign}${sec}s`;
  return `${sign}${min}:${sec.toString().padStart(2, '0')}`;
}

export function formatGameSummaryText(game: CompletedGame, teamName: string): string {
  const dateStr = new Date(game.dateIso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const lines = [
    `${teamName} vs ${game.opponent} (${dateStr})`,
    `Final Score: ${game.scoreUs} - ${game.scoreThem} | Game Time: ${formatMmSs(game.totalGameMs)}`,
    '',
    'Playing Time & Stats Breakdown:',
  ];

  for (const ps of game.playerSummaries) {
    const totalPlay = ps.fieldMs + ps.gkMs;
    const pct = game.totalGameMs > 0 ? Math.round((totalPlay / game.totalGameMs) * 100) : 0;
    const gkTag = ps.gkMs > 0 ? ` (GK ${formatMmSs(ps.gkMs)})` : '';
    const assists = ps.assists ?? 0;
    const statParts: string[] = [];
    if (ps.goals > 0) statParts.push(`${ps.goals}G`);
    if (assists > 0) statParts.push(`${assists}A`);
    const statTag = statParts.length > 0 ? ` • ${statParts.join(' ')}` : '';
    const num = ps.number ? `#${ps.number} ` : '';
    lines.push(
      `• ${num}${ps.name}: ${formatMmSs(ps.fieldMs)} field${gkTag} | ${formatMmSs(ps.benchMs)} bench (${pct}%)${statTag}`,
    );
  }

  return lines.join('\n');
}
