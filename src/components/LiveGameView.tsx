import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Clock,
  Flag,
  MoreVertical,
  Pause,
  Play,
  RotateCcw,
  Shield,
  Sun,
  UserMinus,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';
import type { ActiveGame, FieldSortMode, Player } from '../types';
import {
  applyUndo,
  enterHalftime,
  executeBatchSubs,
  formatMmSs,
  formatSignedDelta,
  getLivePlayerStats,
  getPlayerMatchStats,
  getPositionBalance,
  getRemainingHalfMs,
  getTeamAverageEffectiveMs,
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
  swapGoalkeeper,
  toggleGameClock,
} from '../lib/engine';
import { useWakeLock, vibratePattern } from '../lib/sideline';

interface LiveGameViewProps {
  game: ActiveGame;
  roster: Player[];
  onUpdateGame: (next: ActiveGame) => void;
  onFinishGame: (finalGame: ActiveGame) => void;
  onDiscardGame: () => void;
  onExitToMenu: () => void;
}

export function LiveGameView({
  game,
  roster,
  onUpdateGame,
  onFinishGame,
  onDiscardGame,
  onExitToMenu,
}: LiveGameViewProps) {
  const [now, setNow] = useState(() => Date.now());
  const [selectedOutIds, setSelectedOutIds] = useState<string[]>([]);
  const [selectedInIds, setSelectedInIds] = useState<string[]>([]);
  const [sortMode, setSortMode] = useState<FieldSortMode>('fairness');
  const [showClockSync, setShowClockSync] = useState(false);
  const [syncMin, setSyncMin] = useState('');
  const [syncSec, setSyncSec] = useState('');
  const [showOutDrawer, setShowOutDrawer] = useState(false);
  const [dismissedUndoAt, setDismissedUndoAt] = useState<number | null>(null);

  // Bottom sheets
  const [menuPlayerId, setMenuPlayerId] = useState<string | null>(null);
  const [showGkSheet, setShowGkSheet] = useState(false);
  const [oldGkDest, setOldGkDest] = useState<'bench' | 'on_field'>('bench');
  const [showGoalSheet, setShowGoalSheet] = useState(false);
  const [showHalfConfirm, setShowHalfConfirm] = useState(false);
  const [showEndConfirm, setShowEndConfirm] = useState(false);

  // Halftime 2nd-half lineup picker state
  const [h2GkId, setH2GkId] = useState<string | null>(null);
  const [h2FieldIds, setH2FieldIds] = useState<string[]>([]);

  // Alert deduplication refs
  const alertedStintsRef = useRef<Set<string>>(new Set());
  const alertedHalvesRef = useRef<Set<string>>(new Set());
  const alertedPenaltiesRef = useRef<Set<string>>(new Set());

  const wakeLock = useWakeLock(game.running);

  // Tick every 500ms while clock is running (wall-clock based, safe across phone sleep)
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);

  const rosterMap = useMemo(() => {
    const map: Record<string, Player> = {};
    for (const p of roster) map[p.id] = p;
    return map;
  }, [roster]);

  const activeOutIds = useMemo(
    () => selectedOutIds.filter((id) => game.players[id]?.status === 'on_field'),
    [selectedOutIds, game.players],
  );
  const activeInIds = useMemo(
    () => selectedInIds.filter((id) => game.players[id]?.status === 'bench'),
    [selectedInIds, game.players],
  );
  const selectedOutSet = useMemo(() => new Set(activeOutIds), [activeOutIds]);
  const selectedInSet = useMemo(() => new Set(activeInIds), [activeInIds]);
  const hasSelection = activeOutIds.length > 0 || activeInIds.length > 0;

  const remainingMs = getRemainingHalfMs(game, now);
  const halfExpired =
    (game.phase === 'first_half' || game.phase === 'second_half') && remainingMs <= 0;

  const fieldSorted = useMemo(
    () => sortOnFieldPlayers(game, now, sortMode),
    [game, now, sortMode],
  );
  const benchSorted = useMemo(() => sortBenchPlayers(game, now), [game, now]);
  const teamAvgMs = useMemo(() => getTeamAverageEffectiveMs(game, now), [game, now]);
  const posBalance = useMemo(
    () => getPositionBalance(game, rosterMap, activeOutIds, activeInIds),
    [game, rosterMap, activeOutIds, activeInIds],
  );
  const { goalsByPlayer, assistsByPlayer } = useMemo(() => getPlayerMatchStats(game), [game]);

  const gkState = useMemo(
    () => Object.values(game.players).find((ps) => ps.status === 'gk') ?? null,
    [game.players],
  );
  const gkLive = gkState ? getLivePlayerStats(gkState, game, now) : null;

  const penaltyPlayers = useMemo(
    () =>
      Object.values(game.players)
        .filter((ps) => ps.status === 'penalty')
        .map((ps) => getLivePlayerStats(ps, game, now)),
    [game, now],
  );

  const outPlayers = useMemo(
    () =>
      Object.values(game.players)
        .filter((ps) => ps.status === 'out')
        .map((ps) => rosterMap[ps.playerId])
        .filter(Boolean),
    [game.players, rosterMap],
  );

  const onFieldTotal = fieldSorted.length + (gkState ? 1 : 0);
  const targetTotal = game.config.totalOnField;
  const headcountClass =
    onFieldTotal === targetTotal ? '' : onFieldTotal > targetTotal ? 'over' : 'short';

  const alertMs = game.config.shiftAlertMin > 0 ? game.config.shiftAlertMin * 60 * 1000 : Infinity;
  const warnMs = game.config.shiftAlertMin > 0 ? Math.max(60_000, alertMs - 60_000) : Infinity;

  // Trigger subtle haptics for shift alerts, half expiration, and penalty expiration
  useEffect(() => {
    if (!game.running) return;

    if (halfExpired && !alertedHalvesRef.current.has(game.phase)) {
      alertedHalvesRef.current.add(game.phase);
      vibratePattern([180, 90, 180, 90, 260]);
    }

    if (game.config.shiftAlertMin > 0) {
      for (const s of fieldSorted) {
        const key = `${s.playerId}:${game.players[s.playerId]?.stintStartGameMs ?? 0}`;
        if (s.currentStintMs >= alertMs && !alertedStintsRef.current.has(key)) {
          alertedStintsRef.current.add(key);
          vibratePattern([60, 40, 60]);
        }
      }
    }

    for (const p of penaltyPlayers) {
      const key = `${p.playerId}:${game.players[p.playerId]?.stintStartGameMs ?? 0}`;
      if (p.penaltyRemainingMs <= 0 && !alertedPenaltiesRef.current.has(key)) {
        alertedPenaltiesRef.current.add(key);
        vibratePattern([120, 60, 120]);
      }
    }
  }, [game, halfExpired, fieldSorted, penaltyPlayers, alertMs]);

  // Default 2nd-half lineup suggestions (least-played from 1st half + fresh GK if available)
  const defaultHalf2 = useMemo(() => {
    if (game.phase !== 'halftime') return { gkId: null as string | null, fieldIds: [] as string[] };
    const present = Object.values(game.players).filter((ps) => ps.status !== 'out');
    const sortedLeast = present
      .map((ps) => getLivePlayerStats(ps, game, now))
      .toSorted((a, b) => a.effectivePlayMs - b.effectivePlayMs);

    const currentGkId = gkState?.playerId ?? null;
    const altGk = sortedLeast.find(
      (s) => s.playerId !== currentGkId && rosterMap[s.playerId]?.canPlayGk,
    );
    const chosenGk = altGk?.playerId ?? currentGkId ?? sortedLeast[0]?.playerId ?? null;
    const fieldSpots = Math.max(1, game.config.totalOnField - 1);
    const starters = sortedLeast
      .filter((s) => s.playerId !== chosenGk)
      .slice(0, fieldSpots)
      .map((s) => s.playerId);

    return { gkId: chosenGk, fieldIds: starters };
  }, [game, gkState, rosterMap, now]);

  const activeH2GkId = h2GkId !== null ? h2GkId : defaultHalf2.gkId;
  const activeH2FieldIds = h2FieldIds.length > 0 ? h2FieldIds : defaultHalf2.fieldIds;

  const projectedOnField = onFieldTotal - activeOutIds.length + activeInIds.length;

  const makeSubsLabel = (() => {
    if (!hasSelection) return 'Make Subs';
    if (activeOutIds.length === 1 && activeInIds.length === 1) return 'Make Sub (1)';
    if (activeOutIds.length === activeInIds.length) return `Make Subs (${activeOutIds.length})`;
    if (activeOutIds.length === 0) {
      return activeInIds.length === 1 ? 'Add 1 On Field' : `Add ${activeInIds.length} On Field`;
    }
    if (activeInIds.length === 0) {
      return activeOutIds.length === 1 ? 'Pull 1 Off' : `Pull ${activeOutIds.length} Off`;
    }
    return `Make Subs (${activeOutIds.length} off · ${activeInIds.length} on)`;
  })();

  // Undo banner auto-visibility (12 seconds, manually dismissible)
  const showUndo = Boolean(
    game.lastUndo &&
      game.lastUndo.createdAt !== dismissedUndoAt &&
      now - game.lastUndo.createdAt < 12_000,
  );

  // Handlers
  const handleToggleClock = () => {
    const t = Date.now();
    setNow(t);
    vibratePattern(20);
    onUpdateGame(toggleGameClock(game, t));
  };

  const handleFieldPlayerTap = (playerId: string) => {
    vibratePattern(15);
    setSelectedOutIds((prev) =>
      prev.includes(playerId) ? prev.filter((id) => id !== playerId) : [...prev, playerId],
    );
  };

  const handleBenchPlayerTap = (playerId: string) => {
    vibratePattern(15);
    setSelectedInIds((prev) =>
      prev.includes(playerId) ? prev.filter((id) => id !== playerId) : [...prev, playerId],
    );
  };

  const handleMakeSubs = () => {
    if (!hasSelection) return;
    const t = Date.now();
    setNow(t);
    vibratePattern(35);
    onUpdateGame(executeBatchSubs(game, activeOutIds, activeInIds, rosterMap, t));
    setSelectedOutIds([]);
    setSelectedInIds([]);
  };

  const handleClearSelection = () => {
    setSelectedOutIds([]);
    setSelectedInIds([]);
  };

  const handleUndo = () => {
    const t = Date.now();
    setNow(t);
    vibratePattern(20);
    onUpdateGame(applyUndo(game, t));
  };

  const handleQuickGoal = (playerId: string) => {
    const t = Date.now();
    setNow(t);
    vibratePattern(25);
    onUpdateGame(recordGoal(game, 'us', playerId, rosterMap, t));
  };

  const handleQuickAssist = (playerId: string) => {
    const t = Date.now();
    setNow(t);
    vibratePattern(20);
    onUpdateGame(recordAssist(game, playerId, rosterMap, t));
  };

  const handleRemoveGoal = (playerId: string) => {
    const t = Date.now();
    setNow(t);
    vibratePattern(15);
    onUpdateGame(removeLastPlayerGoal(game, playerId, rosterMap, t));
  };

  const handleRemoveAssist = (playerId: string) => {
    const t = Date.now();
    setNow(t);
    vibratePattern(15);
    onUpdateGame(removeLastPlayerAssist(game, playerId, rosterMap, t));
  };

  const handleSyncExactClock = (e: React.FormEvent) => {
    e.preventDefault();
    const m = Math.max(0, parseInt(syncMin || '0', 10) || 0);
    const s = Math.min(59, Math.max(0, parseInt(syncSec || '0', 10) || 0));
    const t = Date.now();
    setNow(t);
    onUpdateGame(setExactRemainingSeconds(game, m * 60 + s, t));
    setShowClockSync(false);
    setSyncMin('');
    setSyncSec('');
  };

  const handleEnterHalftime = () => {
    const t = Date.now();
    setNow(t);
    setH2GkId(null);
    setH2FieldIds([]);
    onUpdateGame(enterHalftime(game, t));
  };

  const handleStartHalf2 = () => {
    const t = Date.now();
    setNow(t);
    onUpdateGame(startSecondHalf(game, activeH2FieldIds, activeH2GkId, t));
    setH2GkId(null);
    setH2FieldIds([]);
  };

  const menuPlayer = menuPlayerId ? rosterMap[menuPlayerId] : null;
  const menuPlayerState = menuPlayerId ? game.players[menuPlayerId] : null;

  return (
    <>
      {/* STICKY SIDELINE SCOREBOARD & CLOCK HEADER */}
      <header className="live-header">
        <div className="live-top-bar">
          <div className="clock-cluster">
            <button
              id="btn-clock-toggle"
              type="button"
              className={`clock-play-btn ${game.running ? 'running' : ''}`}
              aria-label={game.running ? 'Pause match clock' : 'Start match clock'}
              onClick={handleToggleClock}
              disabled={game.phase === 'halftime'}
            >
              {game.running ? (
                <Pause size={22} aria-hidden="true" />
              ) : (
                <Play size={22} style={{ marginLeft: 2 }} aria-hidden="true" />
              )}
            </button>

            <button
              id="btn-clock-sync"
              type="button"
              className="clock-display-wrap"
              style={{ textAlign: 'left' }}
              onClick={() => setShowClockSync((v) => !v)}
              title="Tap to sync with arena scoreboard"
            >
              <span className="half-label">
                {game.phase === 'first_half'
                  ? '1ST HALF'
                  : game.phase === 'second_half'
                    ? '2ND HALF'
                    : 'HALFTIME'}
                {!game.running && game.phase !== 'halftime' ? (
                  <span className="paused-pill">PAUSED</span>
                ) : wakeLock.locked ? (
                  <span
                    style={{
                      color: 'var(--emerald-bright)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 2,
                    }}
                  >
                    <Sun size={10} aria-hidden="true" /> AWAKE
                  </span>
                ) : null}
              </span>
              <span
                className={`clock-digits ${halfExpired ? 'expired' : !game.running ? 'paused' : ''}`}
              >
                {formatMmSs(remainingMs)}
              </span>
            </button>
          </div>

          {/* COMPACT SCOREBOARD */}
          <div className="score-widget" aria-label="Scoreboard (tap to add a goal)">
            <button
              id="btn-score-us"
              type="button"
              className="score-side"
              onClick={() => setShowGoalSheet(true)}
              title="Tap to record our goal"
            >
              <span className="score-label">US +</span>
              <span className="score-num" style={{ color: 'var(--emerald-bright)' }}>
                {game.scoreUs}
              </span>
            </button>
            <span className="score-divider" aria-hidden="true">
              –
            </span>
            <button
              id="btn-score-them"
              type="button"
              className="score-side"
              onClick={() => {
                const t = Date.now();
                vibratePattern(20);
                onUpdateGame(recordGoal(game, 'them', undefined, rosterMap, t));
              }}
              title="Tap to add opponent goal"
            >
              <span className="score-label">THEM +</span>
              <span className="score-num">{game.scoreThem}</span>
            </button>
          </div>
        </div>

        {/* OPTIONAL CLOCK SYNC BAR */}
        {showClockSync && (
          <div className="clock-nudge-bar">
            <div className="row-gap" style={{ gap: 5 }}>
              <button
                type="button"
                className="btn btn-sm btn-secondary mono"
                onClick={() => onUpdateGame(nudgeRemainingClock(game, -60, Date.now()))}
              >
                -1m
              </button>
              <button
                type="button"
                className="btn btn-sm btn-secondary mono"
                onClick={() => onUpdateGame(nudgeRemainingClock(game, -10, Date.now()))}
              >
                -10s
              </button>
              <button
                type="button"
                className="btn btn-sm btn-secondary mono"
                onClick={() => onUpdateGame(nudgeRemainingClock(game, 10, Date.now()))}
              >
                +10s
              </button>
              <button
                type="button"
                className="btn btn-sm btn-secondary mono"
                onClick={() => onUpdateGame(nudgeRemainingClock(game, 60, Date.now()))}
              >
                +1m
              </button>
            </div>
            <form onSubmit={handleSyncExactClock} className="row-gap" style={{ gap: 4 }}>
              <input
                className="input mono"
                placeholder="MM"
                aria-label="Minutes remaining"
                inputMode="numeric"
                style={{ width: 46, height: 32, padding: '0 6px', fontSize: 13 }}
                value={syncMin}
                onChange={(e) => setSyncMin(e.target.value.slice(0, 2))}
              />
              <span>:</span>
              <input
                className="input mono"
                placeholder="SS"
                aria-label="Seconds remaining"
                inputMode="numeric"
                style={{ width: 46, height: 32, padding: '0 6px', fontSize: 13 }}
                value={syncSec}
                onChange={(e) => setSyncSec(e.target.value.slice(0, 2))}
              />
              <button type="submit" className="btn btn-sm btn-primary">
                Set
              </button>
            </form>
          </div>
        )}

        {/* NAVIGATION, HEADCOUNT, SUB MODE & HALF CONTROLS */}
        <div className="live-controls-row">
          <div className="row-gap" style={{ gap: 6 }}>
            <button
              id="btn-live-tabs"
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ minHeight: 30, padding: '0 8px', fontSize: 12 }}
              onClick={onExitToMenu}
              aria-label="Back to Game, Roster, and History tabs"
            >
              <ArrowLeft size={13} aria-hidden="true" />
              Tabs
            </button>
            <span id="live-headcount-badge" className={`headcount-pill ${headcountClass}`}>
              {onFieldTotal}/{targetTotal} ON
            </span>
          </div>

          <div className="row-gap" style={{ gap: 6 }}>
            {game.phase === 'first_half' ? (
              <button
                id="btn-halftime"
                type="button"
                className={`btn btn-sm ${halfExpired ? 'btn-amber' : 'btn-ghost'}`}
                style={{ minHeight: 30, padding: '0 9px', fontSize: 12 }}
                onClick={() => {
                  if (remainingMs > 60_000) {
                    setShowHalfConfirm(true);
                  } else {
                    handleEnterHalftime();
                  }
                }}
              >
                Half
              </button>
            ) : (
              <button
                id="btn-end-game"
                type="button"
                className={`btn btn-sm ${halfExpired ? 'btn-amber' : 'btn-ghost'}`}
                style={{ minHeight: 30, padding: '0 9px', fontSize: 12 }}
                onClick={() => setShowEndConfirm(true)}
              >
                <Flag size={13} aria-hidden="true" />
                End
              </button>
            )}
          </div>
        </div>
      </header>

      {/* PRE-KICKOFF NON-BLOCKING CUE */}
      {!game.running &&
        game.halfAccumulatedMs === 0 &&
        game.priorHalvesMs === 0 &&
        game.phase === 'first_half' && (
        <div className="kickoff-cue" role="status">
          <Play size={14} style={{ color: 'var(--emerald-bright)', flexShrink: 0 }} aria-hidden="true" />
          <span>
            Clock is paused — tap <strong>▶</strong> at kickoff (tap the time to sync arena clock).
          </span>
        </div>
      )}

      {/* ACTIVE 2-MINUTE BLUE CARD PENALTY BANNER */}
      {penaltyPlayers.map((pen) => {
        const player = rosterMap[pen.playerId];
        const done = pen.penaltyRemainingMs <= 0;
        return (
          <div key={pen.playerId} className={`penalty-banner ${done ? 'expired' : ''}`}>
            <div className="row-gap">
              <Clock size={18} style={{ color: 'var(--coral-bright)', flexShrink: 0 }} aria-hidden="true" />
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>
                  BLUE CARD · #{player?.number || '–'} {player?.name}
                </div>
                <div className="mono" style={{ fontSize: 13, color: 'var(--coral-bright)' }}>
                  {done ? 'PENALTY COMPLETE — RELEASE!' : `${formatMmSs(pen.penaltyRemainingMs)} remaining`}
                </div>
              </div>
            </div>
            <div className="row-gap" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() =>
                  onUpdateGame(movePlayerStatus(game, pen.playerId, 'on_field', rosterMap, Date.now()))
                }
              >
                Field
              </button>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={() =>
                  onUpdateGame(movePlayerStatus(game, pen.playerId, 'bench', rosterMap, Date.now()))
                }
              >
                Bench
              </button>
            </div>
          </div>
        );
      })}

      {/* PINNED GOALKEEPER SLOT */}
      <div className="gk-bar">
        <div className="row-gap" style={{ minWidth: 0, flex: 1 }}>
          <div className="jersey-pill gk">
            {gkState ? rosterMap[gkState.playerId]?.number || 'GK' : 'GK'}
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="row-gap" style={{ gap: 6 }}>
              <span className="pos-badge GK">GK</span>
              <span className="player-name" style={{ fontSize: 15 }}>
                {gkState ? rosterMap[gkState.playerId]?.name : 'No Keeper Assigned'}
              </span>
            </div>
            {gkLive && (
              <div className="player-subline mono" style={{ fontSize: 11 }}>
                <span>GK {formatMmSs(gkLive.gkMs)}</span>
                <span aria-hidden="true">·</span>
                <span>Field {formatMmSs(gkLive.fieldMs)}</span>
              </div>
            )}
          </div>
        </div>
        <div className="row-gap" style={{ gap: 6, flexShrink: 0 }}>
          {gkState && rosterMap[gkState.playerId] && (() => {
            const gkPlayer = rosterMap[gkState.playerId];
            const gkGoals = goalsByPlayer[gkState.playerId] ?? 0;
            const gkAssists = assistsByPlayer[gkState.playerId] ?? 0;
            return (
              <div className="stat-pill-stack">
                <button
                  type="button"
                  className={`stat-pill-btn goal ${gkGoals > 0 ? 'has-val' : ''}`}
                  title="Add goal (+1)"
                  aria-label={`Add goal for ${gkPlayer.name} (game total ${gkGoals})`}
                  onClick={() => handleQuickGoal(gkState.playerId)}
                >
                  <span>+G</span>
                  {gkGoals > 0 && <span className="stat-pill-count mono">{gkGoals}</span>}
                </button>
                <button
                  type="button"
                  className={`stat-pill-btn assist ${gkAssists > 0 ? 'has-val' : ''}`}
                  title="Add assist (+1)"
                  aria-label={`Add assist for ${gkPlayer.name} (game total ${gkAssists})`}
                  onClick={() => handleQuickAssist(gkState.playerId)}
                >
                  <span>+A</span>
                  {gkAssists > 0 && <span className="stat-pill-count mono">{gkAssists}</span>}
                </button>
              </div>
            );
          })()}
          <button
            id="btn-swap-gk"
            type="button"
            className="btn btn-sm btn-keeper"
            style={{ padding: '0 9px', fontSize: 12 }}
            onClick={() => setShowGkSheet(true)}
          >
            <Shield size={13} aria-hidden="true" />
            Swap
          </button>
        </div>
      </div>

      {/* ZONE 1: ON FIELD (SORTED MOST DUE TO SUB OFF) */}
      <section className="zone-section" aria-label="Players on field">
        <div className="zone-header">
          <div className="row-gap" style={{ gap: 6, minWidth: 0 }}>
            <div className="zone-title field">ON FIELD ({fieldSorted.length})</div>
            <span className="pos-summary mono" title="On-field positions (excluding GK)">
              {posBalance.counts.DEF}D · {posBalance.counts.MID}M · {posBalance.counts.FWD}F
              {posBalance.counts.FLEX > 0 ? ` · ${posBalance.counts.FLEX}X` : ''}
            </span>
          </div>
          <div className="segmented" role="group" aria-label="Sort field players">
            <button
              type="button"
              className={`segmented-btn ${sortMode === 'fairness' ? 'active' : ''}`}
              onClick={() => setSortMode('fairness')}
              style={{ padding: '3px 8px', fontSize: 11 }}
            >
              Total
            </button>
            <button
              type="button"
              className={`segmented-btn ${sortMode === 'shift' ? 'active' : ''}`}
              onClick={() => setSortMode('shift')}
              style={{ padding: '3px 8px', fontSize: 11 }}
            >
              Shift
            </button>
          </div>
        </div>

        {fieldSorted.map((stat) => {
          const player = rosterMap[stat.playerId];
          if (!player) return null;
          const isMarkedOut = selectedOutSet.has(stat.playerId);
          const shiftState =
            stat.currentStintMs >= alertMs
              ? 'alert'
              : stat.currentStintMs >= warnMs
                ? 'warn'
                : '';
          const deltaMs = stat.effectivePlayMs - teamAvgMs;
          const showDelta = Math.abs(deltaMs) >= 15_000;
          const playerGoals = goalsByPlayer[stat.playerId] ?? 0;
          const playerAssists = assistsByPlayer[stat.playerId] ?? 0;

          return (
            <div
              key={stat.playerId}
              className={`player-card on-field ${shiftState ? `shift-${shiftState}` : ''} ${
                isMarkedOut ? 'staged-out' : ''
              }`}
            >
              <button
                type="button"
                className="player-tap-area"
                aria-pressed={isMarkedOut}
                onClick={() => handleFieldPlayerTap(stat.playerId)}
              >
                <div className="jersey-pill field">{player.number || '–'}</div>
                <div className="player-info">
                  <div className="player-name-row">
                    <span className="player-name">{player.name}</span>
                    <span className={`pos-badge ${player.position}`}>{player.position}</span>
                    {isMarkedOut && <span className="tag-pill tag-staged-out">OFF</span>}
                  </div>
                  <div className="player-subline mono">
                    <span className="nowrap">Bench {formatMmSs(stat.benchMs)}</span>
                    {stat.gkMs > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="nowrap" style={{ color: 'var(--keeper-bright)' }}>
                          GK {formatMmSs(stat.gkMs)}
                        </span>
                      </>
                    )}
                    {showDelta && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className={`nowrap ${deltaMs > 0 ? 'delta-pos' : 'delta-neg'}`}>
                          {formatSignedDelta(deltaMs)} avg
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div className="player-metrics">
                  <div className="metric-primary-row">
                    <span className="metric-label">Fld</span>
                    <span className="metric-primary">{formatMmSs(stat.fieldMs)}</span>
                  </div>
                  <span className={`metric-shift ${shiftState}`}>
                    Sh {formatMmSs(stat.currentStintMs)}
                  </span>
                </div>
              </button>

              <div className="stat-pill-stack">
                <button
                  type="button"
                  className={`stat-pill-btn goal ${playerGoals > 0 ? 'has-val' : ''}`}
                  title="Add goal (+1)"
                  aria-label={`Add goal for ${player.name} (game total ${playerGoals})`}
                  onClick={() => handleQuickGoal(stat.playerId)}
                >
                  <span>+G</span>
                  {playerGoals > 0 && <span className="stat-pill-count mono">{playerGoals}</span>}
                </button>
                <button
                  type="button"
                  className={`stat-pill-btn assist ${playerAssists > 0 ? 'has-val' : ''}`}
                  title="Add assist (+1)"
                  aria-label={`Add assist for ${player.name} (game total ${playerAssists})`}
                  onClick={() => handleQuickAssist(stat.playerId)}
                >
                  <span>+A</span>
                  {playerAssists > 0 && (
                    <span className="stat-pill-count mono">{playerAssists}</span>
                  )}
                </button>
              </div>

              <button
                type="button"
                className="card-menu-btn"
                aria-label={`More actions for ${player.name}`}
                onClick={() => setMenuPlayerId(stat.playerId)}
              >
                <MoreVertical size={16} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </section>

      {/* ZONE 2: BENCH (AUTO-SORTED NEXT UP AT TOP) */}
      <section className="zone-section" aria-label="Players on bench">
        <div className="zone-header">
          <div className="zone-title bench">BENCH — NEXT UP ({benchSorted.length})</div>
          <span className="text-muted" style={{ fontSize: 11 }}>
            Least played first
          </span>
        </div>

        {benchSorted.map((stat, idx) => {
          const player = rosterMap[stat.playerId];
          if (!player) return null;
          const isMarkedIn = selectedInSet.has(stat.playerId);
          const isNextUp = idx < 2 && !isMarkedIn;
          const deltaMs = stat.effectivePlayMs - teamAvgMs;
          const showDelta = Math.abs(deltaMs) >= 15_000;
          const playerGoals = goalsByPlayer[stat.playerId] ?? 0;
          const playerAssists = assistsByPlayer[stat.playerId] ?? 0;

          return (
            <div
              key={stat.playerId}
              className={`player-card ${isNextUp ? 'bench-next' : ''} ${
                isMarkedIn ? 'staged-in' : ''
              }`}
            >
              <button
                type="button"
                className="player-tap-area"
                aria-pressed={isMarkedIn}
                onClick={() => handleBenchPlayerTap(stat.playerId)}
              >
                <div className="jersey-pill">{player.number || '–'}</div>
                <div className="player-info">
                  <div className="player-name-row">
                    <span className="player-name">{player.name}</span>
                    <span className={`pos-badge ${player.position}`}>{player.position}</span>
                    {playerGoals > 0 && (
                      <span className="stat-mini-badge goal mono">{playerGoals}G</span>
                    )}
                    {playerAssists > 0 && (
                      <span className="stat-mini-badge assist mono">{playerAssists}A</span>
                    )}
                    {isMarkedIn ? (
                      <span className="tag-pill tag-staged-in">IN</span>
                    ) : isNextUp ? (
                      <span className="tag-pill tag-next">NEXT</span>
                    ) : null}
                  </div>
                  <div className="player-subline mono">
                    <span className="nowrap">Bench {formatMmSs(stat.benchMs)}</span>
                    {stat.gkMs > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="nowrap" style={{ color: 'var(--keeper-bright)' }}>
                          GK {formatMmSs(stat.gkMs)}
                        </span>
                      </>
                    )}
                    {showDelta && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className={`nowrap ${deltaMs < 0 ? 'delta-neg' : 'delta-pos'}`}>
                          {formatSignedDelta(deltaMs)} avg
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div className="player-metrics">
                  <div className="metric-primary-row">
                    <span className="metric-label">Field</span>
                    <span className="metric-primary">{formatMmSs(stat.fieldMs)}</span>
                  </div>
                  <span className="metric-shift">Wait {formatMmSs(stat.currentStintMs)}</span>
                </div>
              </button>

              <button
                type="button"
                className="card-menu-btn"
                aria-label={`More actions for ${player.name}`}
                onClick={() => setMenuPlayerId(stat.playerId)}
              >
                <MoreVertical size={16} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </section>

      {/* COLLAPSIBLE OUT / ABSENT / LATE ARRIVAL DRAWER */}
      <section className="zone-section" style={{ paddingBottom: 18 }}>
        <button
          type="button"
          className="row-between"
          aria-expanded={showOutDrawer}
          style={{
            width: '100%',
            padding: '10px 12px',
            borderRadius: 10,
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
          }}
          onClick={() => setShowOutDrawer((v) => !v)}
        >
          <span className="zone-title out">OUT / LATE ARRIVALS ({outPlayers.length})</span>
          <span style={{ color: 'var(--text-muted)', display: 'grid', placeItems: 'center' }}>
            {showOutDrawer ? (
              <ChevronUp size={16} aria-hidden="true" />
            ) : (
              <ChevronDown size={16} aria-hidden="true" />
            )}
          </span>
        </button>

        {showOutDrawer && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
            {outPlayers.length === 0 ? (
              <div className="text-muted" style={{ padding: '4px 8px', fontSize: 12 }}>
                Everyone on the roster is checked in!
              </div>
            ) : (
              outPlayers.map((p) => (
                <div key={p.id} className="roster-row">
                  <div className="jersey-pill">{p.number || '–'}</div>
                  <div style={{ flex: 1 }}>
                    <strong>{p.name}</strong>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={() =>
                      onUpdateGame(movePlayerStatus(game, p.id, 'bench', rosterMap, Date.now()))
                    }
                  >
                    <UserPlus size={14} aria-hidden="true" />
                    Check In
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </section>

      {/* STICKY BOTTOM SUB ACTION DOCK (ALWAYS CLEAR + MAKE SUBS) */}
      <div className="sub-dock" role="region" aria-label="Substitution controls">
        {showUndo && game.lastUndo && (
          <div className="undo-bar" role="status">
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {game.lastUndo.label}
            </span>
            <div className="row-gap" style={{ gap: 6, flexShrink: 0 }}>
              <button
                id="btn-undo-action"
                type="button"
                className="btn btn-sm btn-amber"
                style={{ minHeight: 30, padding: '0 10px', fontSize: 12 }}
                onClick={handleUndo}
              >
                <RotateCcw size={13} aria-hidden="true" />
                Undo
              </button>
              <button
                type="button"
                className="card-menu-btn"
                style={{ width: 28, height: 28 }}
                aria-label="Dismiss notification"
                onClick={() => setDismissedUndoAt(game.lastUndo?.createdAt ?? null)}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {posBalance.zeroDefWarning && (
          <div className="warning-inline">
            <AlertTriangle size={15} style={{ flexShrink: 0 }} aria-hidden="true" />
            Heads up: this leaves 0 DEF players on field.
          </div>
        )}

        {hasSelection && projectedOnField !== targetTotal && (
          <div className="warning-inline">
            <AlertTriangle size={15} style={{ flexShrink: 0 }} aria-hidden="true" />
            After sub: {projectedOnField}/{targetTotal} ON (
            {projectedOnField > targetTotal
              ? `${projectedOnField - targetTotal} extra`
              : `${targetTotal - projectedOnField} short`}
            )
          </div>
        )}

        {hasSelection ? (
          <div className="staged-chips">
            {activeOutIds.map((id) => (
              <span key={`out-${id}`} className="staged-chip">
                <ArrowDown size={12} style={{ color: 'var(--amber-bright)' }} aria-hidden="true" />
                <span style={{ color: 'var(--amber-bright)' }}>{rosterMap[id]?.name}</span>
                <button
                  type="button"
                  aria-label={`Remove ${rosterMap[id]?.name ?? 'player'} from subbing off`}
                  onClick={() => setSelectedOutIds((prev) => prev.filter((x) => x !== id))}
                  style={{ color: 'var(--text-muted)', display: 'grid', placeItems: 'center' }}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </span>
            ))}
            {activeInIds.map((id) => (
              <span key={`in-${id}`} className="staged-chip">
                <ArrowUp size={12} style={{ color: 'var(--emerald-bright)' }} aria-hidden="true" />
                <span style={{ color: 'var(--emerald-bright)' }}>{rosterMap[id]?.name}</span>
                <button
                  type="button"
                  aria-label={`Remove ${rosterMap[id]?.name ?? 'player'} from subbing on`}
                  onClick={() => setSelectedInIds((prev) => prev.filter((x) => x !== id))}
                  style={{ color: 'var(--text-muted)', display: 'grid', placeItems: 'center' }}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        ) : (
          <div className="dock-hint">
            Tap players on field (<strong>OFF</strong>) and bench (<strong>IN</strong>), then hit{' '}
            <strong>Make Subs</strong>.
          </div>
        )}

        <div className="dock-actions">
          <button
            id="btn-clear-subs"
            type="button"
            className="btn btn-secondary"
            style={{ minWidth: 96, minHeight: 48 }}
            disabled={!hasSelection}
            onClick={handleClearSelection}
          >
            Clear
          </button>
          <button
            id="btn-execute-subs"
            type="button"
            className="btn btn-primary btn-lg"
            style={{ flex: 1, minHeight: 48 }}
            disabled={!hasSelection}
            onClick={handleMakeSubs}
          >
            <Zap size={18} aria-hidden="true" />
            {makeSubsLabel}
          </button>
        </div>
      </div>

      {/* PLAYER QUICK-ACTIONS BOTTOM SHEET (Blue Card, GK, Move, Injured/Out) */}
      {menuPlayer && menuPlayerState && (
        <div className="sheet-backdrop" onClick={() => setMenuPlayerId(null)}>
          <div
            className="sheet-panel"
            role="dialog"
            aria-modal="true"
            aria-label={`Actions for ${menuPlayer.name}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-handle" />
            <div className="row-between">
              <div className="row-gap">
                <div className="jersey-pill">{menuPlayer.number || '–'}</div>
                <div>
                  <div className="player-name">{menuPlayer.name}</div>
                  <div className="text-muted" style={{ fontSize: 12 }}>
                    {menuPlayer.position} · Status: {menuPlayerState.status.replace('_', ' ')}
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="card-menu-btn"
                aria-label="Close player menu"
                onClick={() => setMenuPlayerId(null)}
              >
                <X size={18} />
              </button>
            </div>

            {(() => {
              const gCount = goalsByPlayer[menuPlayer.id] ?? 0;
              const aCount = assistsByPlayer[menuPlayer.id] ?? 0;
              return (
                <div className="sheet-stat-grid">
                  <div className="sheet-stat-box">
                    <span className="field-label">Goals</span>
                    <div className="row-gap" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost mono"
                        aria-label={`Remove goal from ${menuPlayer.name}`}
                        disabled={gCount === 0}
                        onClick={() => handleRemoveGoal(menuPlayer.id)}
                      >
                        −1
                      </button>
                      <span className="mono" style={{ minWidth: 22, textAlign: 'center', fontWeight: 700, fontSize: 16 }}>
                        {gCount}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary mono"
                        aria-label={`Add goal for ${menuPlayer.name}`}
                        onClick={() => handleQuickGoal(menuPlayer.id)}
                      >
                        +1
                      </button>
                    </div>
                  </div>
                  <div className="sheet-stat-box">
                    <span className="field-label">Assists</span>
                    <div className="row-gap" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost mono"
                        aria-label={`Remove assist from ${menuPlayer.name}`}
                        disabled={aCount === 0}
                        onClick={() => handleRemoveAssist(menuPlayer.id)}
                      >
                        −1
                      </button>
                      <span className="mono" style={{ minWidth: 22, textAlign: 'center', fontWeight: 700, fontSize: 16 }}>
                        {aCount}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-keeper mono"
                        aria-label={`Add assist for ${menuPlayer.name}`}
                        onClick={() => handleQuickAssist(menuPlayer.id)}
                      >
                        +1
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {menuPlayerState.status === 'on_field' ? (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary btn-full"
                    onClick={() => {
                      onUpdateGame(
                        movePlayerStatus(game, menuPlayer.id, 'bench', rosterMap, Date.now()),
                      );
                      setMenuPlayerId(null);
                    }}
                  >
                    Pull Directly to Bench
                  </button>
                  <button
                    id="btn-give-blue-card"
                    type="button"
                    className="btn btn-danger btn-full"
                    onClick={() => {
                      vibratePattern([80, 40, 80]);
                      onUpdateGame(
                        movePlayerStatus(game, menuPlayer.id, 'penalty', rosterMap, Date.now()),
                      );
                      setMenuPlayerId(null);
                    }}
                  >
                    <Clock size={16} />
                    2:00 Blue Card Penalty Box
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-full"
                  onClick={() => {
                    onUpdateGame(
                      movePlayerStatus(game, menuPlayer.id, 'on_field', rosterMap, Date.now()),
                    );
                    setMenuPlayerId(null);
                  }}
                >
                  Put Directly on Field
                </button>
              )}

              <button
                type="button"
                className="btn btn-keeper btn-full"
                onClick={() => {
                  onUpdateGame(
                    swapGoalkeeper(game, menuPlayer.id, 'bench', rosterMap, Date.now()),
                  );
                  setMenuPlayerId(null);
                }}
              >
                <Shield size={16} />
                Set as Goalkeeper (old GK → Bench)
              </button>

              <button
                type="button"
                className="btn btn-ghost btn-full"
                onClick={() => {
                  onUpdateGame(
                    movePlayerStatus(game, menuPlayer.id, 'out', rosterMap, Date.now()),
                  );
                  setMenuPlayerId(null);
                }}
              >
                <UserMinus size={16} />
                Mark Injured / Left Early (Out)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SWAP GOALKEEPER SHEET */}
      {showGkSheet && (
        <div className="sheet-backdrop" onClick={() => setShowGkSheet(false)}>
          <div
            className="sheet-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Swap Goalkeeper"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-handle" />
            <div className="row-between">
              <h3 className="card-title">
                <Shield size={18} />
                Swap Goalkeeper
              </h3>
              <button
                type="button"
                className="card-menu-btn"
                aria-label="Close swap goalkeeper dialog"
                onClick={() => setShowGkSheet(false)}
              >
                <X size={18} />
              </button>
            </div>

            {gkState && (
              <div className="row-between">
                <span className="text-muted">Send {rosterMap[gkState.playerId]?.name} to:</span>
                <div className="segmented">
                  <button
                    type="button"
                    className={`segmented-btn ${oldGkDest === 'bench' ? 'active' : ''}`}
                    onClick={() => setOldGkDest('bench')}
                  >
                    Bench
                  </button>
                  <button
                    type="button"
                    className={`segmented-btn ${oldGkDest === 'on_field' ? 'active' : ''}`}
                    onClick={() => setOldGkDest('on_field')}
                  >
                    Field
                  </button>
                </div>
              </div>
            )}

            <div className="toggle-row">
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Count GK in playtime fairness</div>
                <div className="text-muted" style={{ fontSize: 11 }}>
                  {game.config.countGkAsPlayTime ? 'GK + Field combined' : 'GK tracked separately'}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Count GK in playtime fairness"
                aria-checked={game.config.countGkAsPlayTime}
                className={`switch ${game.config.countGkAsPlayTime ? 'on' : ''}`}
                onClick={() =>
                  onUpdateGame({
                    ...game,
                    config: {
                      ...game.config,
                      countGkAsPlayTime: !game.config.countGkAsPlayTime,
                    },
                    updatedAt: Date.now(),
                  })
                }
              >
                <span className="switch-knob" />
              </button>
            </div>

            <div className="checkin-grid">
              {Object.values(game.players)
                .filter((ps) => ps.status !== 'out' && ps.status !== 'gk')
                .map((ps) => {
                  const p = rosterMap[ps.playerId];
                  if (!p) return null;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`checkin-tile ${p.canPlayGk ? 'present' : ''}`}
                      onClick={() => {
                        onUpdateGame(
                          swapGoalkeeper(game, p.id, oldGkDest, rosterMap, Date.now()),
                        );
                        setShowGkSheet(false);
                      }}
                    >
                      <div className={`jersey-pill ${p.canPlayGk ? 'gk' : ''}`}>
                        {p.number || '–'}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div className="player-name" style={{ fontSize: 14 }}>
                          {p.name}
                        </div>
                        <div className="text-muted" style={{ fontSize: 11 }}>
                          {ps.status === 'on_field' ? 'On Field' : 'Bench'} · GK{' '}
                          {formatMmSs(ps.gkMs)}
                        </div>
                      </div>
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* RECORD GOAL SHEET */}
      {showGoalSheet && (
        <div className="sheet-backdrop" onClick={() => setShowGoalSheet(false)}>
          <div
            className="sheet-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Record goal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-handle" />
            <div className="row-between">
              <h3 className="card-title">Goal for Us! Who scored?</h3>
              <button
                type="button"
                className="card-menu-btn"
                aria-label="Close goal dialog"
                onClick={() => setShowGoalSheet(false)}
              >
                <X size={18} />
              </button>
            </div>
            <div className="checkin-grid">
              {[...fieldSorted, ...(gkLive ? [gkLive] : [])].map((s) => {
                const p = rosterMap[s.playerId];
                if (!p) return null;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className="checkin-tile present"
                    onClick={() => {
                      vibratePattern(30);
                      onUpdateGame(recordGoal(game, 'us', p.id, rosterMap, Date.now()));
                      setShowGoalSheet(false);
                    }}
                  >
                    <div className="jersey-pill field">{p.number || '–'}</div>
                    <div className="player-name" style={{ fontSize: 14 }}>
                      {p.name}
                    </div>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-full"
              onClick={() => {
                onUpdateGame(recordGoal(game, 'us', undefined, rosterMap, Date.now()));
                setShowGoalSheet(false);
              }}
            >
              Add Goal (No Scorer)
            </button>
          </div>
        </div>
      )}

      {/* HALFTIME HANDOFF SHEET */}
      {game.phase === 'halftime' && (
        <div className="sheet-backdrop">
          <div
            className="sheet-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Halftime Handoff"
          >
            <div className="sheet-handle" />
            <div className="row-between">
              <div>
                <h3 className="card-title">Halftime Handoff</h3>
                <p className="card-hint">
                  Sorted by least 1st-half playtime. Pick 2nd-half GK &amp;{' '}
                  {Math.max(1, game.config.totalOnField - 1)} starters.
                </p>
              </div>
              <span
                className="mono"
                style={{ fontSize: 18, fontWeight: 700, whiteSpace: 'nowrap', flexShrink: 0 }}
              >
                {game.scoreUs}–{game.scoreThem}
              </span>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="stats-table">
                <thead>
                  <tr>
                    <th>Player</th>
                    <th className="num">Field</th>
                    <th className="num">GK</th>
                    <th className="num">Half 2</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.values(game.players)
                    .filter((ps) => ps.status !== 'out')
                    .map((ps) => getLivePlayerStats(ps, game, now))
                    .toSorted((a, b) => a.effectivePlayMs - b.effectivePlayMs)
                    .map((stat) => {
                      const p = rosterMap[stat.playerId];
                      if (!p) return null;
                      const isGk = activeH2GkId === p.id;
                      const isField = activeH2FieldIds.includes(p.id);
                      const maxField = Math.max(1, game.config.totalOnField - 1);

                      return (
                        <tr key={p.id}>
                          <td>
                            <strong>
                              {p.number ? `#${p.number} ` : ''}
                              {p.name}
                            </strong>
                          </td>
                          <td className="num">{formatMmSs(stat.fieldMs)}</td>
                          <td className="num" style={{ color: 'var(--keeper-bright)' }}>
                            {stat.gkMs > 0 ? formatMmSs(stat.gkMs) : '–'}
                          </td>
                          <td className="num" aria-label={`2nd half role for ${p.name}`}>
                            <div className="row-gap" style={{ justifyContent: 'flex-end', gap: 5 }}>
                              <button
                                type="button"
                                aria-label={`Start ${p.name} on field for 2nd half`}
                                className={`btn btn-sm ${isField ? 'btn-primary' : 'btn-ghost'}`}
                                style={{ minHeight: 28, padding: '0 8px', fontSize: 11 }}
                                onClick={() => {
                                  if (isGk) setH2GkId('');
                                  if (isField) {
                                    setH2FieldIds(activeH2FieldIds.filter((id) => id !== p.id));
                                  } else if (activeH2FieldIds.length < maxField) {
                                    setH2FieldIds([...activeH2FieldIds, p.id]);
                                  }
                                }}
                              >
                                Field
                              </button>
                              <button
                                type="button"
                                aria-label={`Start ${p.name} as goalkeeper for 2nd half`}
                                className={`btn btn-sm ${isGk ? 'btn-keeper' : 'btn-ghost'}`}
                                style={{ minHeight: 28, padding: '0 8px', fontSize: 11 }}
                                onClick={() => {
                                  setH2FieldIds(activeH2FieldIds.filter((id) => id !== p.id));
                                  setH2GkId(isGk ? '' : p.id);
                                }}
                              >
                                GK
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            <button
              id="btn-start-half-2"
              type="button"
              className="btn btn-primary btn-lg btn-full"
              onClick={handleStartHalf2}
            >
              <Play size={18} />
              Start 2nd Half ({activeH2FieldIds.length + (activeH2GkId ? 1 : 0)}/{game.config.totalOnField})
            </button>
          </div>
        </div>
      )}

      {/* EARLY HALFTIME CONFIRMATION SHEET */}
      {showHalfConfirm && (
        <div className="sheet-backdrop" onClick={() => setShowHalfConfirm(false)}>
          <div
            className="sheet-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Start Halftime"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-handle" />
            <h3 className="card-title">Start Halftime now?</h3>
            <p className="card-hint">
              There&apos;s still <strong className="mono">{formatMmSs(remainingMs)}</strong> left in
              the 1st half. Starting halftime pauses the clock and lets you set your 2nd-half
              lineup.
            </p>
            <div className="field-grid">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowHalfConfirm(false)}
              >
                Keep Playing
              </button>
              <button
                id="btn-confirm-halftime"
                type="button"
                className="btn btn-amber"
                onClick={() => {
                  setShowHalfConfirm(false);
                  handleEnterHalftime();
                }}
              >
                Go to Halftime
              </button>
            </div>
          </div>
        </div>
      )}

      {/* END GAME CONFIRMATION SHEET */}
      {showEndConfirm && (
        <div className="sheet-backdrop" onClick={() => setShowEndConfirm(false)}>
          <div
            className="sheet-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Finish Match"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sheet-handle" />
            <h3 className="card-title">Finish Match?</h3>
            <p className="card-hint">
              Final score{' '}
              <strong className="mono">
                {game.scoreUs} – {game.scoreThem}
              </strong>{' '}
              vs {game.config.opponent || 'Opponent'}. Saving logs every player&apos;s Field, GK,
              and Bench totals to History and prepares a shareable text summary.
            </p>
            <button
              id="btn-confirm-save-game"
              type="button"
              className="btn btn-primary btn-lg btn-full"
              onClick={() => {
                setShowEndConfirm(false);
                onFinishGame(game);
              }}
            >
              Save Match &amp; View Summary
            </button>
            <div className="field-grid">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowEndConfirm(false)}
              >
                Keep Playing
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  setShowEndConfirm(false);
                  onDiscardGame();
                }}
              >
                Discard Match
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
