import { useMemo, useState } from 'react';
import { Check, ChevronDown, Play, Shield, SlidersHorizontal, Sparkles, Users } from 'lucide-react';
import type { CompletedGame, GameConfig, Player } from '../types';
import { computeSeasonTotals, formatMmSs, pickBalancedStarters } from '../lib/engine';

interface GameSetupViewProps {
  roster: Player[];
  history: CompletedGame[];
  defaultConfig: GameConfig;
  onStartGame: (params: {
    config: GameConfig;
    presentPlayerIds: string[];
    starterFieldIds: string[];
    starterGkId: string | null;
  }) => void;
  onGoToRoster: () => void;
}

const FORMATS = [
  { label: '5v5', total: 5 },
  { label: '6v6', total: 6 },
  { label: '7v7', total: 7 },
  { label: '8v8', total: 8 },
];

const HALF_OPTIONS = [15, 20, 22, 25];
const SHIFT_ALERTS = [
  { label: 'Off', min: 0 },
  { label: '3m', min: 3 },
  { label: '4m', min: 4 },
  { label: '5m', min: 5 },
];

export function GameSetupView({
  roster,
  history,
  defaultConfig,
  onStartGame,
  onGoToRoster,
}: GameSetupViewProps) {
  const [config, setConfig] = useState<GameConfig>({ ...defaultConfig, opponent: '' });
  const [presentIds, setPresentIds] = useState<string[]>(() => roster.map((p) => p.id));
  const [starterGkId, setStarterGkId] = useState<string | null>(
    () => roster.find((p) => p.canPlayGk)?.id ?? roster[0]?.id ?? null,
  );
  const [starterFieldIds, setStarterFieldIds] = useState<string[]>(() =>
    pickBalancedStarters(
      roster.map((p) => p.id),
      roster,
      history,
      Math.max(1, defaultConfig.totalOnField - 1),
      roster.find((p) => p.canPlayGk)?.id ?? roster[0]?.id ?? null,
    ),
  );
  const [selectionMode, setSelectionMode] = useState<'attendance' | 'starters'>('attendance');

  const fieldSpots = Math.max(1, config.totalOnField - 1);

  const seasonAvgMap = useMemo(() => {
    const totals = computeSeasonTotals(roster, history);
    return new Map(totals.map((t) => [t.playerId, t]));
  }, [roster, history]);

  const presentSet = new Set(presentIds);
  const starterFieldSet = new Set(starterFieldIds);

  if (roster.length === 0) {
    return (
      <section className="card">
        <div className="empty-state">
          <Users size={30} aria-hidden="true" />
          <div>
            <strong>Add your team roster first</strong>
            <p className="card-hint" style={{ marginTop: 4 }}>
              Once players are added, pre-game check-in takes less than 10 seconds.
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={onGoToRoster}>
            Go to Roster
          </button>
        </div>
      </section>
    );
  }

  const togglePresent = (playerId: string) => {
    if (presentSet.has(playerId)) {
      setPresentIds((prev) => prev.filter((id) => id !== playerId));
      setStarterFieldIds((prev) => prev.filter((id) => id !== playerId));
      if (starterGkId === playerId) setStarterGkId(null);
    } else {
      setPresentIds((prev) => [...prev, playerId]);
    }
  };

  const handleTapInStarterMode = (playerId: string) => {
    if (!presentSet.has(playerId)) return;
    if (starterGkId === playerId) {
      setStarterGkId(null);
      return;
    }
    if (starterFieldSet.has(playerId)) {
      setStarterFieldIds((prev) => prev.filter((id) => id !== playerId));
    } else if (starterFieldIds.length < fieldSpots) {
      setStarterFieldIds((prev) => [...prev, playerId]);
    }
  };

  const assignGk = (playerId: string) => {
    if (!presentSet.has(playerId)) {
      setPresentIds((prev) => [...prev, playerId]);
    }
    setStarterFieldIds((prev) => prev.filter((id) => id !== playerId));
    setStarterGkId((prev) => (prev === playerId ? null : playerId));
  };

  const handleAutoPick = () => {
    const gk =
      starterGkId && presentSet.has(starterGkId)
        ? starterGkId
        : roster.find((p) => presentSet.has(p.id) && p.canPlayGk)?.id ?? presentIds[0] ?? null;
    setStarterGkId(gk);
    setStarterFieldIds(pickBalancedStarters(presentIds, roster, history, fieldSpots, gk));
  };

  const handleFormatChange = (total: number) => {
    setConfig((c) => ({ ...c, totalOnField: total }));
    const nextFieldSpots = Math.max(1, total - 1);
    setStarterFieldIds((prev) => prev.slice(0, nextFieldSpots));
  };

  const handleStart = () => {
    // Ensure valid starters if user skipped starter selection
    let finalGk = starterGkId && presentSet.has(starterGkId) ? starterGkId : null;
    let finalField = starterFieldIds.filter((id) => presentSet.has(id) && id !== finalGk);
    if (!finalGk && presentIds.length > 0) {
      finalGk = roster.find((p) => presentSet.has(p.id) && p.canPlayGk)?.id ?? presentIds[0];
      finalField = finalField.filter((id) => id !== finalGk);
    }
    if (finalField.length < fieldSpots) {
      const remaining = presentIds.filter((id) => id !== finalGk && !finalField.includes(id));
      finalField = [...finalField, ...remaining.slice(0, fieldSpots - finalField.length)];
    }
    onStartGame({
      config,
      presentPlayerIds: presentIds,
      starterFieldIds: finalField,
      starterGkId: finalGk,
    });
  };

  const startersCount = starterFieldIds.length + (starterGkId ? 1 : 0);
  const rulesSummary = [
    `${config.totalOnField}v${config.totalOnField}`,
    `${config.halfLengthMin}m`,
    config.shiftAlertMin > 0 ? `${config.shiftAlertMin}m alert` : 'No alert',
    config.countGkAsPlayTime ? 'GK counted' : 'GK separate',
  ].join(' · ');

  return (
    <div className="setup-stack">
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">Match Setup</h2>
          <span className="text-muted" style={{ fontSize: 12 }}>
            Ready in 1 tap
          </span>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="input-opponent">
            Opponent (optional)
          </label>
          <input
            id="input-opponent"
            className="input"
            placeholder="e.g. Metro United Blue"
            value={config.opponent}
            onChange={(e) => setConfig((c) => ({ ...c, opponent: e.target.value }))}
          />
        </div>

        <details className="rules-disclosure">
          <summary className="rules-summary">
            <span className="row-gap" style={{ minWidth: 0, gap: 8 }}>
              <SlidersHorizontal size={15} style={{ color: 'var(--emerald-bright)', flexShrink: 0 }} aria-hidden="true" />
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--text-primary)' }}>
                  Match Rules
                </span>
                <span className="text-muted" style={{ display: 'block', fontSize: 12 }}>
                  {rulesSummary}
                </span>
              </span>
            </span>
            <span className="rules-chevron">
              Edit
              <ChevronDown size={15} aria-hidden="true" />
            </span>
          </summary>

          <div className="rules-body">
            <div className="field-group">
              <span className="field-label">Format ({fieldSpots} field + 1 GK)</span>
              <div className="segmented" style={{ width: '100%', justifyContent: 'space-between' }}>
                {FORMATS.map((f) => (
                  <button
                    key={f.total}
                    type="button"
                    className={`segmented-btn ${config.totalOnField === f.total ? 'active' : ''}`}
                    style={{ flex: 1 }}
                    onClick={() => handleFormatChange(f.total)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="field-group">
              <span className="field-label">Half Length (min)</span>
              <div className="segmented" style={{ width: '100%', justifyContent: 'space-between' }}>
                {HALF_OPTIONS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`segmented-btn ${config.halfLengthMin === m ? 'active' : ''}`}
                    style={{ flex: 1 }}
                    onClick={() => setConfig((c) => ({ ...c, halfLengthMin: m }))}
                  >
                    {m}m
                  </button>
                ))}
              </div>
            </div>

            <div className="field-group">
              <span className="field-label">Shift Fatigue Alert (highlight &amp; vibrate)</span>
              <div className="segmented" style={{ width: '100%', justifyContent: 'space-between' }}>
                {SHIFT_ALERTS.map((a) => (
                  <button
                    key={a.min}
                    type="button"
                    className={`segmented-btn ${config.shiftAlertMin === a.min ? 'active' : ''}`}
                    style={{ flex: 1 }}
                    onClick={() => setConfig((c) => ({ ...c, shiftAlertMin: a.min }))}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="toggle-row">
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>Count GK minutes as field time</div>
                <div className="text-muted" style={{ fontSize: 12 }}>
                  {config.countGkAsPlayTime
                    ? 'ON — GK minutes count toward playing-time fairness'
                    : 'OFF — GK minutes are tracked separately from field minutes'}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Count GK minutes as field time"
                aria-checked={config.countGkAsPlayTime}
                className={`switch ${config.countGkAsPlayTime ? 'on' : ''}`}
                onClick={() => setConfig((c) => ({ ...c, countGkAsPlayTime: !c.countGkAsPlayTime }))}
              >
                <span className="switch-knob" />
              </button>
            </div>
          </div>
        </details>
      </section>

      <section className="card">
        <div className="segmented" style={{ width: '100%' }}>
          <button
            type="button"
            id="tab-checkin-attendance"
            className={`segmented-btn ${selectionMode === 'attendance' ? 'active' : ''}`}
            style={{ flex: 1 }}
            onClick={() => setSelectionMode('attendance')}
          >
            1. Here ({presentIds.length})
          </button>
          <button
            type="button"
            id="tab-checkin-starters"
            className={`segmented-btn ${selectionMode === 'starters' ? 'active' : ''}`}
            style={{ flex: 1 }}
            onClick={() => setSelectionMode('starters')}
          >
            2. Starters ({startersCount}/{config.totalOnField})
          </button>
        </div>

        <div className="row-between">
          <p className="card-hint" style={{ fontSize: 12 }}>
            {selectionMode === 'attendance' ? (
              <>
                Tap anyone <strong>absent</strong> today to exclude them.
              </>
            ) : (
              <>
                Tap <strong>{fieldSpots} field</strong> starters + <strong>1 GK</strong> (shield).
              </>
            )}
          </p>
          {selectionMode === 'attendance' ? (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ flexShrink: 0 }}
              onClick={() =>
                setPresentIds(presentIds.length === roster.length ? [] : roster.map((p) => p.id))
              }
            >
              {presentIds.length === roster.length ? 'Clear' : 'All Here'}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              style={{ flexShrink: 0 }}
              onClick={handleAutoPick}
            >
              <Sparkles size={13} aria-hidden="true" />
              Auto-Pick
            </button>
          )}
        </div>

        {selectionMode === 'attendance' ? (
          <div className="checkin-grid">
            {roster.map((player) => {
              const isHere = presentSet.has(player.id);
              return (
                <button
                  key={player.id}
                  type="button"
                  className={`checkin-tile ${isHere ? 'present' : 'absent'}`}
                  onClick={() => togglePresent(player.id)}
                >
                  <div className={`jersey-pill ${isHere ? 'field' : ''}`}>
                    {isHere ? <Check size={15} aria-hidden="true" /> : player.number || '–'}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="player-name" style={{ fontSize: 14 }}>
                      {player.name}
                    </div>
                    <div className="row-gap" style={{ marginTop: 2, gap: 4 }}>
                      <span className={`pos-badge ${player.position}`}>{player.position}</span>
                      {player.canPlayGk && <span className="pos-badge GK">GK</span>}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="checkin-grid">
            {roster
              .filter((p) => presentSet.has(p.id))
              .map((player) => {
                const isGk = starterGkId === player.id;
                const isField = starterFieldSet.has(player.id);
                const seasonStat = seasonAvgMap.get(player.id);
                return (
                  <div
                    key={player.id}
                    className={`checkin-tile ${
                      isGk ? 'starter-gk' : isField ? 'starter-field' : ''
                    }`}
                    style={{ padding: '8px 6px 8px 9px' }}
                  >
                    <button
                      type="button"
                      onClick={() => handleTapInStarterMode(player.id)}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        textAlign: 'left',
                      }}
                    >
                      <div className={`jersey-pill ${isGk ? 'gk' : isField ? 'field' : ''}`}>
                        {player.number || '–'}
                      </div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="player-name" style={{ fontSize: 14 }}>
                          {player.name}
                        </div>
                        <div
                          className="text-muted"
                          style={{ fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                        >
                          {isGk
                            ? 'Keeper'
                            : isField
                              ? 'Starter'
                              : seasonStat && seasonStat.gamesAttended > 0
                                ? `Avg ${formatMmSs(seasonStat.avgFieldMsPerGame)}`
                                : 'Bench'}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="card-menu-btn"
                      aria-label={`Set ${player.name} as starting goalkeeper`}
                      title="Set as Starting GK"
                      onClick={() => assignGk(player.id)}
                      style={{
                        color: isGk ? 'var(--keeper-bright)' : 'var(--text-muted)',
                        width: 32,
                        height: 32,
                      }}
                    >
                      <Shield size={15} aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
          </div>
        )}
      </section>

      <div className="setup-start-bar">
        <button
          id="btn-start-match"
          type="button"
          className="btn btn-primary btn-lg btn-full"
          disabled={presentIds.length < 2}
          onClick={handleStart}
        >
          <Play size={18} aria-hidden="true" />
          Start Match ({presentIds.length} Ready)
        </button>
      </div>
    </div>
  );
}
