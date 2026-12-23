import { useMemo, useState } from 'react';
import { BarChart3, Check, ChevronDown, ChevronUp, Share2, Trash2, Trophy } from 'lucide-react';
import type { CompletedGame, Player } from '../types';
import {
  computeSeasonOverview,
  computeSeasonTotals,
  formatGameSummaryText,
  formatMmSs,
  type SeasonPlayerStats,
} from '../lib/engine';

interface HistoryViewProps {
  teamName: string;
  roster: Player[];
  history: CompletedGame[];
  onDeleteGame: (gameId: string) => void;
}

type SeasonSortKey = 'name' | 'games' | 'goals' | 'assists' | 'points' | 'avg' | 'gk';
type SortDirection = 'ascending' | 'descending';

const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const COLUMN_LABELS: Record<SeasonSortKey, string> = {
  name: 'Player',
  games: 'Games played',
  goals: 'Goals',
  assists: 'Assists',
  points: 'Points',
  avg: 'Average field time',
  gk: 'Goalkeeper time',
};

function defaultDirectionFor(key: SeasonSortKey): SortDirection {
  if (key === 'name' || key === 'avg') return 'ascending';
  return 'descending';
}

function sortSeasonRows(
  rows: SeasonPlayerStats[],
  key: SeasonSortKey,
  direction: SortDirection,
): SeasonPlayerStats[] {
  const factor = direction === 'ascending' ? 1 : -1;
  return rows.toSorted((a, b) => {
    let diff = 0;
    switch (key) {
      case 'name':
        diff = NAME_COLLATOR.compare(a.name, b.name);
        break;
      case 'games':
        diff = a.gamesAttended - b.gamesAttended;
        break;
      case 'goals':
        diff = a.totalGoals - b.totalGoals || a.totalAssists - b.totalAssists;
        break;
      case 'assists':
        diff = a.totalAssists - b.totalAssists || a.totalGoals - b.totalGoals;
        break;
      case 'points':
        diff = a.totalPoints - b.totalPoints || a.totalGoals - b.totalGoals;
        break;
      case 'avg':
        diff = a.avgFieldMsPerGame - b.avgFieldMsPerGame;
        break;
      case 'gk':
        diff = a.totalGkMs - b.totalGkMs;
        break;
    }
    if (diff !== 0) return factor * diff;
    return NAME_COLLATOR.compare(a.name, b.name);
  });
}

export function HistoryView({ teamName, roster, history, onDeleteGame }: HistoryViewProps) {
  const [tab, setTab] = useState<'games' | 'season'>('games');
  const [expandedId, setExpandedId] = useState<string | null>(history[0]?.id ?? null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SeasonSortKey>('points');
  const [sortDir, setSortDir] = useState<SortDirection>('descending');
  const [sortAnnouncement, setSortAnnouncement] = useState('');

  const seasonOverview = useMemo(() => computeSeasonOverview(history), [history]);
  const seasonTotals = useMemo(() => computeSeasonTotals(roster, history), [roster, history]);
  const sortedSeason = useMemo(
    () => sortSeasonRows(seasonTotals, sortKey, sortDir),
    [seasonTotals, sortKey, sortDir],
  );

  const handleSort = (nextKey: SeasonSortKey, explicitDir?: SortDirection) => {
    const nextDir =
      explicitDir ??
      (sortKey === nextKey
        ? sortDir === 'ascending'
          ? 'descending'
          : 'ascending'
        : defaultDirectionFor(nextKey));
    setSortKey(nextKey);
    setSortDir(nextDir);
    setSortAnnouncement(
      `Sorted by ${COLUMN_LABELS[nextKey]}, ${nextDir}, ${seasonTotals.length} players`,
    );
  };

  const handleShare = async (game: CompletedGame) => {
    const text = formatGameSummaryText(game, teamName);
    try {
      if (navigator.share) {
        await navigator.share({
          title: `${teamName} vs ${game.opponent}`,
          text,
        });
        return;
      }
    } catch {
      // User canceled share or unsupported; fall back to clipboard
    }

    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(game.id);
      setTimeout(() => setCopiedId(null), 2500);
    } catch {
      // Final fallback
      window.prompt('Copy game summary for Head Coach:', text);
    }
  };

  const renderSortHeader = (
    key: SeasonSortKey,
    label: string,
    title: string,
    isNumeric = true,
  ) => {
    const isActive = sortKey === key;
    return (
      <th
        scope="col"
        className={`${isNumeric ? 'num' : ''} nowrap`}
        aria-label={COLUMN_LABELS[key]}
        aria-sort={isActive ? sortDir : undefined}
      >
        <button
          type="button"
          className={`sort-header-btn ${isNumeric ? 'num' : ''}`}
          title={title}
          onClick={() => handleSort(key)}
        >
          <span>{label}</span>
          <span className="sort-indicator" aria-hidden="true" />
        </button>
      </th>
    );
  };

  return (
    <>
      <div className="row-between">
        <div className="segmented" style={{ width: '100%' }}>
          <button
            type="button"
            id="tab-history-games"
            className={`segmented-btn ${tab === 'games' ? 'active' : ''}`}
            style={{ flex: 1 }}
            onClick={() => setTab('games')}
          >
            Games ({history.length})
          </button>
          <button
            type="button"
            id="tab-history-season"
            className={`segmented-btn ${tab === 'season' ? 'active' : ''}`}
            style={{ flex: 1 }}
            onClick={() => setTab('season')}
          >
            Season Stats
          </button>
        </div>
      </div>

      {tab === 'games' ? (
        history.length === 0 ? (
          <section className="card">
            <div className="empty-state">
              <Trophy size={28} aria-hidden="true" />
              <div>
                <strong>No completed games yet</strong>
                <p className="card-hint" style={{ marginTop: 4 }}>
                  When you finish a game, full playing time breakdowns, goals, assists, and a 1-tap
                  text summary for the head coach appear here.
                </p>
              </div>
            </div>
          </section>
        ) : (
          history.map((game) => {
            const isExpanded = expandedId === game.id;
            const fieldTimes = game.playerSummaries.map((p) => p.fieldMs);
            const spreadMs =
              fieldTimes.length > 1 ? Math.max(...fieldTimes) - Math.min(...fieldTimes) : 0;
            const dateLabel = new Date(game.dateIso).toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
            });
            const gameAssists = game.playerSummaries.reduce(
              (sum, ps) => sum + (ps.assists ?? 0),
              0,
            );

            return (
              <section key={game.id} className="card">
                <button
                  type="button"
                  className="row-between"
                  aria-expanded={isExpanded}
                  style={{ width: '100%', textAlign: 'left' }}
                  onClick={() => setExpandedId(isExpanded ? null : game.id)}
                >
                  <div>
                    <div className="card-title" style={{ fontSize: 16 }}>
                      vs {game.opponent}
                    </div>
                    <div className="text-muted" style={{ fontSize: 12 }}>
                      {dateLabel} · {formatMmSs(game.totalGameMs)} · Spread{' '}
                      <span className="mono">{formatMmSs(spreadMs)}</span>
                      {gameAssists > 0 ? ` · ${gameAssists}A` : ''}
                    </div>
                  </div>
                  <div className="row-gap">
                    <span
                      className="mono"
                      style={{
                        fontSize: 18,
                        fontWeight: 700,
                        padding: '4px 10px',
                        borderRadius: 8,
                        background: 'var(--bg-base)',
                        border: '1px solid var(--border-medium)',
                      }}
                    >
                      {game.scoreUs}–{game.scoreThem}
                    </span>
                    {isExpanded ? (
                      <ChevronUp size={18} aria-hidden="true" />
                    ) : (
                      <ChevronDown size={18} aria-hidden="true" />
                    )}
                  </div>
                </button>

                {isExpanded && (
                  <>
                    <div
                      className="table-scroll"
                      role="region"
                      aria-label={`Box score vs ${game.opponent}`}
                    >
                      <table className="stats-table">
                        <caption className="sr-only">
                          Playing time, goals, and assists vs {game.opponent}
                        </caption>
                        <thead>
                          <tr>
                            <th scope="col">Player</th>
                            <th scope="col" className="num">
                              Field
                            </th>
                            <th scope="col" className="num">
                              GK
                            </th>
                            <th scope="col" className="num">
                              Bench
                            </th>
                            <th scope="col" className="num">
                              %
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {game.playerSummaries.map((ps) => {
                            const pct =
                              game.totalGameMs > 0
                                ? Math.round(((ps.fieldMs + ps.gkMs) / game.totalGameMs) * 100)
                                : 0;
                            const assists = ps.assists ?? 0;
                            return (
                              <tr key={ps.playerId}>
                                <th scope="row" className="row-head">
                                  <strong>
                                    {ps.number ? `#${ps.number} ` : ''}
                                    {ps.name}
                                  </strong>
                                  {ps.goals > 0 && (
                                    <span
                                      className="stat-mini-badge goal mono"
                                      style={{ marginLeft: 5 }}
                                    >
                                      {ps.goals}G
                                    </span>
                                  )}
                                  {assists > 0 && (
                                    <span
                                      className="stat-mini-badge assist mono"
                                      style={{ marginLeft: 4 }}
                                    >
                                      {assists}A
                                    </span>
                                  )}
                                </th>
                                <td className="num">{formatMmSs(ps.fieldMs)}</td>
                                <td className="num" style={{ color: 'var(--keeper-bright)' }}>
                                  {ps.gkMs > 0 ? formatMmSs(ps.gkMs) : '–'}
                                </td>
                                <td className="num" style={{ color: 'var(--text-secondary)' }}>
                                  {formatMmSs(ps.benchMs)}
                                </td>
                                <td className="num">{pct}%</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="row-between">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ flex: 1 }}
                        onClick={() => void handleShare(game)}
                      >
                        {copiedId === game.id ? (
                          <Check size={15} aria-hidden="true" />
                        ) : (
                          <Share2 size={15} aria-hidden="true" />
                        )}
                        {copiedId === game.id
                          ? 'Copied Summary!'
                          : 'Share / Copy for Head Coach'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label="Delete game log"
                        onClick={() => onDeleteGame(game.id)}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </div>
                  </>
                )}
              </section>
            );
          })
        )
      ) : (
        <>
          {seasonOverview.gamesPlayed > 0 && (
            <section className="season-overview-grid" aria-label="Season team summary">
              <div className="overview-tile">
                <span className="overview-label">Record</span>
                <span className="overview-value mono">
                  {seasonOverview.wins}–{seasonOverview.losses}
                  {seasonOverview.draws > 0 ? `–${seasonOverview.draws}` : ''}
                </span>
              </div>
              <div className="overview-tile">
                <span className="overview-label">Goals</span>
                <span className="overview-value mono" style={{ color: 'var(--emerald-bright)' }}>
                  {seasonOverview.goalsFor}
                </span>
              </div>
              <div className="overview-tile">
                <span className="overview-label">Assists</span>
                <span className="overview-value mono" style={{ color: 'var(--keeper-bright)' }}>
                  {seasonOverview.totalAssists}
                </span>
              </div>
              <div className="overview-tile">
                <span className="overview-label">Against</span>
                <span className="overview-value mono">{seasonOverview.goalsAgainst}</span>
              </div>
            </section>
          )}

          <section className="card">
            <div className="card-header">
              <h2 className="card-title" id="season-stats-heading">
                <BarChart3 size={18} aria-hidden="true" />
                Season Stats
              </h2>
              <div className="segmented" role="group" aria-label="Quick stat sort">
                <button
                  type="button"
                  className={`segmented-btn ${sortKey === 'points' ? 'active' : ''}`}
                  style={{ padding: '4px 9px', fontSize: 11 }}
                  onClick={() => handleSort('points', 'descending')}
                >
                  Scoring
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${sortKey === 'avg' ? 'active' : ''}`}
                  style={{ padding: '4px 9px', fontSize: 11 }}
                  onClick={() => handleSort('avg', 'ascending')}
                >
                  Fairness
                </button>
              </div>
            </div>

            {seasonTotals.length === 0 ? (
              <p className="card-hint">
                Add players and finish a game to track season goals, assists, and playing time.
              </p>
            ) : (
              <>
                <div className="sr-only" role="status">
                  {sortAnnouncement}
                </div>
                <div
                  className="table-scroll"
                  role="region"
                  aria-labelledby="season-stats-heading"
                >
                  <table className="stats-table season-stats-table">
                    <caption className="sr-only">
                      Season goals, assists, points, and average playing time by player
                    </caption>
                    <thead>
                      <tr>
                        {renderSortHeader('name', 'Player', 'Sort by player name', false)}
                        {renderSortHeader('games', 'GP', 'Games played')}
                        {renderSortHeader('goals', 'G', 'Total goals')}
                        {renderSortHeader('assists', 'A', 'Total assists')}
                        {renderSortHeader('points', 'Pts', 'Total points (Goals + Assists)')}
                        {renderSortHeader('avg', 'Avg', 'Average field time per game')}
                        {renderSortHeader('gk', 'GK', 'Total goalkeeper time')}
                      </tr>
                    </thead>
                    <tbody>
                      {sortedSeason.map((p) => (
                        <tr key={p.playerId}>
                          <th scope="row" className="row-head nowrap">
                            <strong>
                              {p.number ? `#${p.number} ` : ''}
                              {p.name}
                            </strong>
                          </th>
                          <td className="num">{p.gamesAttended}</td>
                          <td
                            className="num"
                            style={
                              p.totalGoals > 0
                                ? { color: 'var(--emerald-bright)', fontWeight: 700 }
                                : undefined
                            }
                          >
                            {p.totalGoals || '–'}
                          </td>
                          <td
                            className="num"
                            style={
                              p.totalAssists > 0
                                ? { color: 'var(--keeper-bright)', fontWeight: 700 }
                                : undefined
                            }
                          >
                            {p.totalAssists || '–'}
                          </td>
                          <td
                            className="num"
                            style={p.totalPoints > 0 ? { fontWeight: 700 } : undefined}
                          >
                            {p.totalPoints || '–'}
                          </td>
                          <td className="num">{formatMmSs(p.avgFieldMsPerGame)}</td>
                          <td className="num" style={{ color: 'var(--keeper-bright)' }}>
                            {p.totalGkMs > 0 ? formatMmSs(p.totalGkMs) : '–'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="card-hint" style={{ fontSize: 11 }}>
                  Tap any column header to sort. <strong>Pts</strong> = Goals + Assists.
                </p>
              </>
            )}
          </section>
        </>
      )}
    </>
  );
}
