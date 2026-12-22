import { useMemo, useState } from 'react';
import { BarChart3, Check, ChevronDown, ChevronUp, Share2, Trash2, Trophy } from 'lucide-react';
import type { CompletedGame, Player } from '../types';
import { computeSeasonTotals, formatGameSummaryText, formatMmSs } from '../lib/engine';

interface HistoryViewProps {
  teamName: string;
  roster: Player[];
  history: CompletedGame[];
  onDeleteGame: (gameId: string) => void;
}

export function HistoryView({ teamName, roster, history, onDeleteGame }: HistoryViewProps) {
  const [tab, setTab] = useState<'games' | 'season'>('games');
  const [expandedId, setExpandedId] = useState<string | null>(history[0]?.id ?? null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const seasonTotals = useMemo(() => computeSeasonTotals(roster, history), [roster, history]);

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
            Season Fairness
          </button>
        </div>
      </div>

      {tab === 'games' ? (
        history.length === 0 ? (
          <section className="card">
            <div className="empty-state">
              <Trophy size={28} />
              <div>
                <strong>No completed games yet</strong>
                <p className="card-hint" style={{ marginTop: 4 }}>
                  When you finish a game, full playing time breakdowns and a 1-tap text summary for
                  the head coach appear here.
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

            return (
              <section key={game.id} className="card">
                <button
                  type="button"
                  className="row-between"
                  style={{ width: '100%', textAlign: 'left' }}
                  onClick={() => setExpandedId(isExpanded ? null : game.id)}
                >
                  <div>
                    <div className="card-title" style={{ fontSize: 16 }}>
                      vs {game.opponent}
                    </div>
                    <div className="text-muted" style={{ fontSize: 12 }}>
                      {dateLabel} · {formatMmSs(game.totalGameMs)} played · Spread{' '}
                      <span className="mono">{formatMmSs(spreadMs)}</span>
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
                    {isExpanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                  </div>
                </button>

                {isExpanded && (
                  <>
                    <div style={{ overflowX: 'auto' }}>
                      <table className="stats-table">
                        <thead>
                          <tr>
                            <th>Player</th>
                            <th className="num">Field</th>
                            <th className="num">GK</th>
                            <th className="num">Bench</th>
                            <th className="num">%</th>
                          </tr>
                        </thead>
                        <tbody>
                          {game.playerSummaries.map((ps) => {
                            const pct =
                              game.totalGameMs > 0
                                ? Math.round(((ps.fieldMs + ps.gkMs) / game.totalGameMs) * 100)
                                : 0;
                            return (
                              <tr key={ps.playerId}>
                                <td>
                                  <strong>
                                    {ps.number ? `#${ps.number} ` : ''}
                                    {ps.name}
                                  </strong>
                                  {ps.goals > 0 && (
                                    <span
                                      className="pos-badge FWD"
                                      style={{ marginLeft: 6 }}
                                    >
                                      {ps.goals}G
                                    </span>
                                  )}
                                </td>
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
                        {copiedId === game.id ? <Check size={15} /> : <Share2 size={15} />}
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
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </>
                )}
              </section>
            );
          })
        )
      ) : (
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <BarChart3 size={18} />
              Season Playing Time
            </h2>
            <span className="text-muted" style={{ fontSize: 12 }}>
              Sorted lowest avg first
            </span>
          </div>
          {seasonTotals.length === 0 ? (
            <p className="card-hint">Add players and finish a game to track season fairness.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="stats-table">
                <thead>
                  <tr>
                    <th>Player</th>
                    <th className="num nowrap" title="Games played">
                      Games
                    </th>
                    <th className="num nowrap" title="Average field time per game">
                      Avg
                    </th>
                    <th className="num nowrap" title="Total goalkeeper time">
                      GK
                    </th>
                    <th className="num nowrap" title="Total goals scored">
                      Goals
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {seasonTotals.map((p) => (
                    <tr key={p.playerId}>
                      <td className="nowrap">
                        <strong>
                          {p.number ? `#${p.number} ` : ''}
                          {p.name}
                        </strong>
                      </td>
                      <td className="num">{p.gamesAttended}</td>
                      <td className="num">{formatMmSs(p.avgFieldMsPerGame)}</td>
                      <td className="num" style={{ color: 'var(--keeper-bright)' }}>
                        {p.totalGkMs > 0 ? formatMmSs(p.totalGkMs) : '–'}
                      </td>
                      <td className="num">{p.totalGoals || '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </>
  );
}
