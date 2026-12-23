import { describe, expect, it } from 'vitest';
import {
  applyUndo,
  BLUE_CARD_MS,
  computeSeasonOverview,
  computeSeasonTotals,
  createActiveGame,
  enterHalftime,
  executeBatchSubs,
  executeStagedSwaps,
  finalizeGame,
  formatGameSummaryText,
  getLivePlayerStats,
  getPlayerMatchStats,
  getPositionBalance,
  getRemainingHalfMs,
  movePlayerStatus,
  nudgeRemainingClock,
  recordAssist,
  recordGoal,
  removeLastPlayerAssist,
  removeLastPlayerGoal,
  setExactRemainingSeconds,
  sortBenchPlayers,
  sortOnFieldPlayers,
  startSecondHalf,
  suggestSwapPairs,
  swapGoalkeeper,
  toggleGameClock,
} from './engine';
import { createDemoState, createInitialState, parseBulkRosterText } from './storage';
import { mergeStates } from './sync';
import type { GameConfig, Player } from '../types';

const ROSTER: Player[] = [
  { id: 'p1', name: 'Liam', number: '1', position: 'DEF', canPlayGk: true, active: true },
  { id: 'p2', name: 'Noah', number: '4', position: 'DEF', canPlayGk: false, active: true },
  { id: 'p3', name: 'Lucas', number: '7', position: 'MID', canPlayGk: false, active: true },
  { id: 'p4', name: 'Owen', number: '10', position: 'MID', canPlayGk: false, active: true },
  { id: 'p5', name: 'Caleb', number: '11', position: 'FWD', canPlayGk: false, active: true },
  { id: 'p6', name: 'Aiden', number: '14', position: 'FWD', canPlayGk: false, active: true },
  { id: 'p7', name: 'Wyatt', number: '19', position: 'DEF', canPlayGk: false, active: true },
  { id: 'p8', name: 'Dylan', number: '22', position: 'FWD', canPlayGk: false, active: true },
];

const ROSTER_MAP = Object.fromEntries(ROSTER.map((p) => [p.id, p]));

const CONFIG: GameConfig = {
  opponent: 'Metro Blues',
  totalOnField: 6, // 5 field + 1 GK
  halfLengthMin: 20,
  shiftAlertMin: 4,
  countGkAsPlayTime: false,
};

describe('SubLine game engine', () => {
  it('tracks wall-clock field, GK, and bench timers accurately across pause & resume', () => {
    const t0 = 1_000_000;
    let game = createActiveGame({
      config: CONFIG,
      presentPlayerIds: ROSTER.map((p) => p.id),
      starterFieldIds: ['p2', 'p3', 'p4', 'p5', 'p6'],
      starterGkId: 'p1',
      allPlayers: ROSTER,
      now: t0,
    });

    // Start clock at t0, advance 3 minutes
    game = toggleGameClock(game, t0);
    const t1 = t0 + 180_000;
    expect(getRemainingHalfMs(game, t1)).toBe(17 * 60_000);
    expect(getLivePlayerStats(game.players.p1, game, t1).gkMs).toBe(180_000);
    expect(getLivePlayerStats(game.players.p2, game, t1).fieldMs).toBe(180_000);
    expect(getLivePlayerStats(game.players.p7, game, t1).benchMs).toBe(180_000);

    // Pause for 2 minutes of real time — game timers must not advance while paused
    game = toggleGameClock(game, t1);
    const t2 = t1 + 120_000;
    expect(getLivePlayerStats(game.players.p2, game, t2).fieldMs).toBe(180_000);
    expect(getRemainingHalfMs(game, t2)).toBe(17 * 60_000);
  });

  it('executes staged swaps atomically and supports clean 1-tap Undo', () => {
    const t0 = 1_000_000;
    let game = createActiveGame({
      config: CONFIG,
      presentPlayerIds: ROSTER.map((p) => p.id),
      starterFieldIds: ['p2', 'p3', 'p4', 'p5', 'p6'],
      starterGkId: 'p1',
      allPlayers: ROSTER,
      now: t0,
    });

    game = toggleGameClock(game, t0);
    const tSub = t0 + 240_000; // 4 minutes in

    const suggested = suggestSwapPairs(game, ROSTER_MAP, tSub, 2, 'fairness');
    expect(suggested).toHaveLength(2);

    game = { ...game, stagedSwaps: suggested };
    game = executeStagedSwaps(game, ROSTER_MAP, tSub);

    expect(game.stagedSwaps).toHaveLength(0);
    expect(game.players[suggested[0].inPlayerId].status).toBe('on_field');
    expect(game.players[suggested[0].outPlayerId].status).toBe('bench');
    expect(game.lastUndo).not.toBeNull();

    // Undo restores previous statuses
    game = applyUndo(game, tSub + 2_000);
    expect(game.players[suggested[0].inPlayerId].status).toBe('bench');
    expect(game.players[suggested[0].outPlayerId].status).toBe('on_field');
  });

  it('respects countGkAsPlayTime toggle when sorting bench fairness', () => {
    const t0 = 1_000_000;
    let game = createActiveGame({
      config: { ...CONFIG, countGkAsPlayTime: false },
      presentPlayerIds: ROSTER.map((p) => p.id),
      starterFieldIds: ['p2', 'p3', 'p4', 'p5', 'p6'],
      starterGkId: 'p1',
      allPlayers: ROSTER,
      now: t0,
    });

    game = toggleGameClock(game, t0);
    const t1 = t0 + 300_000; // 5 min: p1 has 5m GK, 0m field; p7 has 0m GK, 0m field
    // Swap p1 (GK) to bench, p7 into GK
    game = swapGoalkeeper(game, 'p7', 'bench', ROSTER_MAP, t1);
    const t2 = t1 + 60_000;

    // With countGkAsPlayTime=false: p1 has 0 field time (same as p8), p8 sat longer -> p8 is #1, p1 is #2
    const benchSeparate = sortBenchPlayers(game, t2);
    expect(benchSeparate.map((b) => b.playerId)).toEqual(['p8', 'p1']);
    expect(benchSeparate[1].effectivePlayMs).toBe(0);

    // With countGkAsPlayTime=true: p1 has 5m effective playtime vs p8 0m
    const gameCountGk = {
      ...game,
      config: { ...game.config, countGkAsPlayTime: true },
    };
    const benchCounted = sortBenchPlayers(gameCountGk, t2);
    expect(benchCounted[0].playerId).toBe('p8');
    expect(benchCounted[1].effectivePlayMs).toBe(300_000);
  });

  it('triggers zero-DEF warning when a staged swap removes the only defender on field', () => {
    const t0 = 1_000_000;
    let game = createActiveGame({
      config: CONFIG,
      presentPlayerIds: ROSTER.map((p) => p.id),
      starterFieldIds: ['p2', 'p3', 'p4', 'p5', 'p6'], // only p2 is DEF on field
      starterGkId: 'p1',
      allPlayers: ROSTER,
      now: t0,
    });

    // Stage p2 (DEF) off for p8 (FWD) on
    game = {
      ...game,
      stagedSwaps: [{ id: 's1', outPlayerId: 'p2', inPlayerId: 'p8' }],
    };

    const balance = getPositionBalance(game, ROSTER_MAP);
    expect(balance.counts.DEF).toBe(1);
    expect(balance.afterStaged.DEF).toBe(0);
    expect(balance.zeroDefWarning).toBe(true);
  });

  it('runs a 2-minute blue card penalty countdown and syncs scoreboard clock independently', () => {
    const t0 = 1_000_000;
    let game = createActiveGame({
      config: CONFIG,
      presentPlayerIds: ROSTER.map((p) => p.id),
      starterFieldIds: ['p2', 'p3', 'p4', 'p5', 'p6'],
      starterGkId: 'p1',
      allPlayers: ROSTER,
      now: t0,
    });

    game = toggleGameClock(game, t0);
    const tCard = t0 + 60_000;
    game = movePlayerStatus(game, 'p3', 'penalty', ROSTER_MAP, tCard);

    expect(game.players.p3.penaltyRemainingMs).toBe(BLUE_CARD_MS);
    expect(getLivePlayerStats(game.players.p3, game, tCard + 45_000).penaltyRemainingMs).toBe(
      75_000,
    );

    // Nudging display clock does not distort player elapsed field time
    const fieldBeforeNudge = getLivePlayerStats(game.players.p2, game, tCard + 45_000).fieldMs;
    game = nudgeRemainingClock(game, -10, tCard + 45_000);
    expect(getLivePlayerStats(game.players.p2, game, tCard + 45_000).fieldMs).toBe(
      fieldBeforeNudge,
    );

    game = setExactRemainingSeconds(game, 600, tCard + 45_000);
    expect(getRemainingHalfMs(game, tCard + 45_000)).toBe(600_000);
  });

  it('transitions cleanly through Halftime, 2nd Half, Goals, and Finalize summary', () => {
    const t0 = 1_000_000;
    let game = createActiveGame({
      config: CONFIG,
      presentPlayerIds: ROSTER.map((p) => p.id),
      starterFieldIds: ['p2', 'p3', 'p4', 'p5', 'p6'],
      starterGkId: 'p1',
      allPlayers: ROSTER,
      now: t0,
    });

    game = toggleGameClock(game, t0);
    game = recordGoal(game, 'us', 'p5', ROSTER_MAP, t0 + 120_000);
    game = enterHalftime(game, t0 + 600_000); // 10 min first half
    expect(game.phase).toBe('halftime');
    expect(game.running).toBe(false);

    game = startSecondHalf(game, ['p7', 'p8', 'p2', 'p3', 'p4'], 'p5', t0 + 700_000);
    expect(game.phase).toBe('second_half');
    expect(game.players.p5.status).toBe('gk');

    game = toggleGameClock(game, t0 + 700_000);
    const completed = finalizeGame(game, ROSTER_MAP, t0 + 1_300_000); // +10 min second half

    expect(completed.totalGameMs).toBe(1_200_000);
    expect(completed.scoreUs).toBe(1);
    const p5Summary = completed.playerSummaries.find((s) => s.playerId === 'p5')!;
    expect(p5Summary.fieldMs).toBe(600_000);
    expect(p5Summary.gkMs).toBe(600_000);
    expect(p5Summary.goals).toBe(1);

    const text = formatGameSummaryText(completed, 'Demo U13');
    expect(text).toContain('Demo U13 vs Metro Blues');
    expect(text).toContain('Final Score: 1 - 0');
    expect(text).toContain('#11 Caleb');

    // Field sorting places longest shift on top in shift mode
    const sorted = sortOnFieldPlayers(game, t0 + 1_300_000, 'shift');
    expect(sorted).toHaveLength(5);
  });

  it('executes free-form batch subs (equal or uneven) atomically with Undo and zero-DEF check', () => {
    const t0 = 1_000_000;
    let game = createActiveGame({
      config: CONFIG,
      presentPlayerIds: ROSTER.map((p) => p.id),
      starterFieldIds: ['p2', 'p3', 'p4', 'p5', 'p6'], // only p2 is DEF on field
      starterGkId: 'p1',
      allPlayers: ROSTER,
      now: t0,
    });

    game = toggleGameClock(game, t0);
    const t1 = t0 + 180_000;

    // Previewing p2 (DEF) off and p8 (FWD) on triggers zero-DEF warning
    const projected = getPositionBalance(game, ROSTER_MAP, ['p2'], ['p8']);
    expect(projected.counts.DEF).toBe(1);
    expect(projected.afterStaged.DEF).toBe(0);
    expect(projected.zeroDefWarning).toBe(true);

    // Execute 2-off, 2-on batch sub in arbitrary order
    game = executeBatchSubs(game, ['p2', 'p3'], ['p7', 'p8'], ROSTER_MAP, t1);
    expect(game.players.p2.status).toBe('bench');
    expect(game.players.p3.status).toBe('bench');
    expect(game.players.p7.status).toBe('on_field');
    expect(game.players.p8.status).toBe('on_field');
    expect(game.lastUndo?.label).toBe('Made 2 subs');

    // Undo restores all 4 players atomically
    game = applyUndo(game, t1 + 1_000);
    expect(game.players.p2.status).toBe('on_field');
    expect(game.players.p7.status).toBe('bench');

    // Supports uneven 1-sided move (e.g., pulling 1 player off)
    game = executeBatchSubs(game, ['p5'], [], ROSTER_MAP, t1 + 2_000);
    expect(game.players.p5.status).toBe('bench');
    expect(game.lastUndo?.label).toBe('Pulled Caleb to bench');
  });

  it('tracks player goals and assists with Undo, decrement adjustments, and Season Stats aggregation', () => {
    const t0 = 1_000_000;
    let game = createActiveGame({
      config: CONFIG,
      presentPlayerIds: ROSTER.map((p) => p.id),
      starterFieldIds: ['p2', 'p3', 'p4', 'p5', 'p6'],
      starterGkId: 'p1',
      allPlayers: ROSTER,
      now: t0,
    });

    game = toggleGameClock(game, t0);
    // Score + assist
    game = recordGoal(game, 'us', 'p5', ROSTER_MAP, t0 + 60_000);
    game = recordAssist(game, 'p3', ROSTER_MAP, t0 + 61_000);
    game = recordGoal(game, 'us', 'p5', ROSTER_MAP, t0 + 120_000);
    game = recordAssist(game, 'p1', ROSTER_MAP, t0 + 121_000); // GK assist

    expect(game.scoreUs).toBe(2);
    let stats = getPlayerMatchStats(game);
    expect(stats.goalsByPlayer.p5).toBe(2);
    expect(stats.assistsByPlayer.p3).toBe(1);
    expect(stats.assistsByPlayer.p1).toBe(1);

    // Undo reverses the most recent assist
    game = applyUndo(game, t0 + 122_000);
    stats = getPlayerMatchStats(game);
    expect(stats.assistsByPlayer.p1).toBeUndefined();
    expect(stats.assistsByPlayer.p3).toBe(1);
    expect(game.scoreUs).toBe(2);

    // Manual removal adjusts goal + score cleanly, and no-ops when 0
    game = removeLastPlayerGoal(game, 'p5', ROSTER_MAP, t0 + 130_000);
    expect(game.scoreUs).toBe(1);
    expect(getPlayerMatchStats(game).goalsByPlayer.p5).toBe(1);
    expect(removeLastPlayerGoal(game, 'p2', ROSTER_MAP, t0 + 131_000)).toBe(game);

    // Re-add p5 goal and remove p3 assist then undo removal
    game = recordGoal(game, 'us', 'p5', ROSTER_MAP, t0 + 140_000);
    game = removeLastPlayerAssist(game, 'p3', ROSTER_MAP, t0 + 141_000);
    expect(getPlayerMatchStats(game).assistsByPlayer.p3).toBeUndefined();
    game = applyUndo(game, t0 + 142_000);
    expect(getPlayerMatchStats(game).assistsByPlayer.p3).toBe(1);

    // Opponent goal
    game = recordGoal(game, 'them', undefined, ROSTER_MAP, t0 + 150_000);

    const game1 = finalizeGame(game, ROSTER_MAP, t0 + 600_000);
    const p5Summary = game1.playerSummaries.find((s) => s.playerId === 'p5')!;
    const p3Summary = game1.playerSummaries.find((s) => s.playerId === 'p3')!;
    expect(p5Summary.goals).toBe(2);
    expect(p5Summary.assists).toBe(0);
    expect(p3Summary.assists).toBe(1);

    const summaryText = formatGameSummaryText(game1, 'Demo Squad');
    expect(summaryText).toContain('2G');
    expect(summaryText).toContain('1A');

    // Backwards-compatible legacy completed game (no assists field on summaries)
    const legacyGame = {
      ...game1,
      id: 'legacy_game',
      scoreUs: 1,
      scoreThem: 1,
      assists: undefined,
      playerSummaries: game1.playerSummaries.map(({ assists: _ignored, ...rest }) => ({
        ...rest,
        goals: rest.playerId === 'p3' ? 1 : 0,
      })),
    };

    const overview = computeSeasonOverview([game1, legacyGame]);
    expect(overview).toEqual({
      gamesPlayed: 2,
      wins: 1,
      losses: 0,
      draws: 1,
      goalsFor: 3,
      goalsAgainst: 2,
      totalAssists: 1,
    });

    const season = computeSeasonTotals(ROSTER, [game1, legacyGame]);
    const p5Season = season.find((s) => s.playerId === 'p5')!;
    const p3Season = season.find((s) => s.playerId === 'p3')!;
    expect(p5Season.totalGoals).toBe(2);
    expect(p5Season.totalAssists).toBe(0);
    expect(p5Season.totalPoints).toBe(2);
    expect(p3Season.totalGoals).toBe(1);
    expect(p3Season.totalAssists).toBe(1);
    expect(p3Season.totalPoints).toBe(2);
  });

  it('pre-seeds Demo Mode with realistic completed games linked to the demo roster', () => {
    const demo = createDemoState();
    const rosterIds = new Set(demo.roster.map((p) => p.id));

    expect(demo.history).toHaveLength(3);
    for (const g of demo.history) {
      for (const ps of g.playerSummaries) {
        expect(rosterIds.has(ps.playerId)).toBe(true);
        expect(ps.fieldMs + ps.gkMs + ps.benchMs).toBe(g.totalGameMs);
      }
    }

    const overview = computeSeasonOverview(demo.history);
    expect(overview).toEqual({
      gamesPlayed: 3,
      wins: 2,
      losses: 0,
      draws: 1,
      goalsFor: 12,
      goalsAgainst: 6,
      totalAssists: 10,
    });

    const season = computeSeasonTotals(demo.roster, demo.history);
    const riley = season.find((s) => s.name === 'Riley')!;
    const taylor = season.find((s) => s.name === 'Taylor')!;
    expect(riley.totalGoals).toBe(4);
    expect(riley.totalAssists).toBe(1);
    expect(riley.totalPoints).toBe(5);
    expect(taylor.totalGoals).toBe(1);
    expect(taylor.totalAssists).toBe(3);
    expect(taylor.totalPoints).toBe(4);
  });

  it('preserves remote custom team roster and name over uninitialized local defaults and Demo Mode', () => {
    const parsedRoster = parseBulkRosterText('Alex\nJordan\nSam\n7. Taylor MID\n- 11 Riley FWD GK');
    expect(parsedRoster).toHaveLength(5);
    expect(parsedRoster[0]).toMatchObject({ name: 'Alex', number: '', position: 'FLEX', canPlayGk: false });
    expect(parsedRoster[3]).toMatchObject({ name: 'Taylor', number: '7', position: 'MID', canPlayGk: false });
    expect(parsedRoster[4]).toMatchObject({ name: 'Riley', number: '11', position: 'FWD', canPlayGk: true });

    const remoteTeam = {
      ...createInitialState('CUSTOM14'),
      settings: {
        ...createInitialState('CUSTOM14').settings,
        teamName: 'Custom Club U14',
        teamCode: 'CUSTOM14',
      },
      roster: parsedRoster,
      updatedAt: 1_700_000_000_000,
    };

    // Uninitialized local placeholder for the same team must never overwrite remote
    const freshLocalPlaceholder = createInitialState('CUSTOM14');
    expect(freshLocalPlaceholder.updatedAt).toBe(0);
    const mergedFromPlaceholder = mergeStates(freshLocalPlaceholder, remoteTeam);
    expect(mergedFromPlaceholder.settings.teamName).toBe('Custom Club U14');
    expect(mergedFromPlaceholder.roster.map((p) => p.name)).toEqual([
      'Alex',
      'Jordan',
      'Sam',
      'Taylor',
      'Riley',
    ]);

    // Newer Demo Mode state (different teamCode) must never bleed into a custom team
    const newerDemo = { ...createDemoState(), updatedAt: remoteTeam.updatedAt + 60_000 };
    const mergedFromDemo = mergeStates(newerDemo, remoteTeam);
    expect(mergedFromDemo.settings.teamCode).toBe('CUSTOM14');
    expect(mergedFromDemo.settings.teamName).toBe('Custom Club U14');
    expect(mergedFromDemo.roster).toHaveLength(5);
    expect(mergedFromDemo.history).toHaveLength(0);
  });
});
