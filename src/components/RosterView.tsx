import { useRef, useState } from 'react';
import {
  Cloud,
  Download,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import type { AppState, Player, PositionTag, SyncState, TeamSettings } from '../types';
import { makeId } from '../lib/engine';
import { createSampleRoster, exportStateJson, parseImportedState } from '../lib/storage';

interface RosterViewProps {
  mode: 'demo' | 'team';
  state: AppState;
  syncState: SyncState;
  isAdmin: boolean;
  onUpdateSettings: (patch: Partial<TeamSettings>) => void;
  onUpdateRoster: (roster: Player[]) => void;
  onPullCloud: () => Promise<void>;
  onPushCloud: () => Promise<void>;
  onImportState: (next: AppState) => void;
  onStartSetup: () => void;
  onSwitchTeam: () => void;
  onResetDemo: () => void;
  onOpenAdmin: () => void;
}

const POSITIONS: PositionTag[] = ['DEF', 'MID', 'FWD', 'FLEX'];

export function RosterView({
  mode,
  state,
  syncState,
  isAdmin,
  onUpdateSettings,
  onUpdateRoster,
  onPullCloud,
  onPushCloud,
  onImportState,
  onStartSetup,
  onSwitchTeam,
  onResetDemo,
  onOpenAdmin,
}: RosterViewProps) {
  const [name, setName] = useState('');
  const [number, setNumber] = useState('');
  const [position, setPosition] = useState<PositionTag>('FLEX');
  const [canPlayGk, setCanPlayGk] = useState(false);
  const [showTeamSync, setShowTeamSync] = useState(false);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleAddPlayer = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const next: Player = {
      id: makeId('plr'),
      name: trimmed.slice(0, 40),
      number: number.trim().slice(0, 3),
      position,
      canPlayGk,
      active: true,
    };
    onUpdateRoster([...state.roster, next]);
    setName('');
    setNumber('');
    setPosition('FLEX');
    setCanPlayGk(false);
  };

  const cyclePosition = (playerId: string) => {
    onUpdateRoster(
      state.roster.map((p) => {
        if (p.id !== playerId) return p;
        const idx = POSITIONS.indexOf(p.position);
        return { ...p, position: POSITIONS[(idx + 1) % POSITIONS.length] };
      }),
    );
  };

  const toggleGk = (playerId: string) => {
    onUpdateRoster(
      state.roster.map((p) => (p.id === playerId ? { ...p, canPlayGk: !p.canPlayGk } : p)),
    );
  };

  const removePlayer = (playerId: string) => {
    onUpdateRoster(state.roster.filter((p) => p.id !== playerId));
  };

  const handleLoadSample = () => {
    onUpdateRoster(createSampleRoster());
  };

  const handleExport = () => {
    const json = exportStateJson(state);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `subline-${state.settings.teamCode.toLowerCase()}-backup.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseImportedState(text);
      onImportState(imported);
      setImportFeedback('Backup restored!');
    } catch {
      setImportFeedback('Could not read backup file.');
    } finally {
      e.target.value = '';
      setTimeout(() => setImportFeedback(null), 3000);
    }
  };

  return (
    <>
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Users size={18} />
            Team Roster ({state.roster.length})
          </h2>
          {state.roster.length === 0 ? (
            <button
              type="button"
              id="btn-load-sample-roster"
              className="btn btn-sm btn-secondary"
              onClick={handleLoadSample}
            >
              <Sparkles size={14} />
              Sample 12
            </button>
          ) : (
            <button
              type="button"
              id="btn-go-setup"
              className="btn btn-sm btn-primary"
              onClick={onStartSetup}
            >
              Game Check-In
            </button>
          )}
        </div>

        <form onSubmit={handleAddPlayer} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '64px 1fr', gap: 8 }}>
            <input
              id="input-player-number"
              className="input mono"
              placeholder="#"
              aria-label="Jersey number"
              value={number}
              onChange={(e) => setNumber(e.target.value.slice(0, 3))}
            />
            <input
              id="input-player-name"
              className="input"
              placeholder="Player name (e.g. Alex)"
              aria-label="Player name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="row-between" style={{ gap: 8 }}>
            <div className="segmented" role="group" aria-label="Preferred position" style={{ flex: 1 }}>
              {POSITIONS.map((pos) => (
                <button
                  key={pos}
                  type="button"
                  className={`segmented-btn ${position === pos ? 'active' : ''}`}
                  style={{ flex: 1, padding: '5px 6px' }}
                  onClick={() => setPosition(pos)}
                >
                  {pos}
                </button>
              ))}
            </div>

            <button
              type="button"
              className={`choice-chip ${canPlayGk ? 'selected' : ''}`}
              onClick={() => setCanPlayGk((v) => !v)}
              style={{ minHeight: 34, padding: '0 9px', fontSize: 12, whiteSpace: 'nowrap' }}
            >
              <Shield size={12} style={{ marginRight: 4, verticalAlign: '-1px' }} aria-hidden="true" />
              GK
            </button>

            <button
              id="btn-add-player"
              type="submit"
              className="btn btn-sm btn-primary"
              style={{ whiteSpace: 'nowrap' }}
              disabled={!name.trim()}
            >
              <Plus size={15} aria-hidden="true" />
              Add
            </button>
          </div>
        </form>

        {state.roster.length === 0 ? (
          <div className="empty-state">
            <Users size={28} aria-hidden="true" />
            <div>
              <strong>No players yet</strong>
              <p className="card-hint" style={{ marginTop: 4 }}>
                Add your squad above, or tap <strong>Sample 12</strong> to try a full indoor roster
                right away.
              </p>
            </div>
          </div>
        ) : (
          <>
            <p className="card-hint" style={{ fontSize: 12 }}>
              Tap any player&apos;s position or <strong>GK</strong> badge below to toggle it.
            </p>
            <div className="roster-list">
              {state.roster.map((player) => (
                <div key={player.id} className="roster-row">
                  <div className={`jersey-pill ${player.canPlayGk ? 'gk' : ''}`}>
                    {player.number || '–'}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="player-name" style={{ fontSize: 15 }}>
                      {player.name}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`pos-badge ${player.position}`}
                    onClick={() => cyclePosition(player.id)}
                    title="Tap to change position"
                    style={{ padding: '6px 9px', fontSize: 11 }}
                  >
                    {player.position}
                  </button>
                  <button
                    type="button"
                    className={`pos-badge ${player.canPlayGk ? 'GK' : ''}`}
                    onClick={() => toggleGk(player.id)}
                    title="Toggle Goalkeeper option"
                    style={{
                      padding: '6px 9px',
                      fontSize: 11,
                      opacity: player.canPlayGk ? 1 : 0.45,
                    }}
                  >
                    GK
                  </button>
                  <button
                    type="button"
                    className="card-menu-btn"
                    aria-label={`Remove ${player.name}`}
                    onClick={() => removePlayer(player.id)}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Cloud size={18} />
            {mode === 'demo' ? 'Interactive Demo Mode' : 'Team Settings & Sync'}
          </h2>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setShowTeamSync((s) => !s)}
          >
            {showTeamSync ? 'Hide' : 'Manage'}
          </button>
        </div>
        <p className="card-hint">
          {mode === 'demo' ? (
            <>
              Running in public <strong>Demo Mode</strong> — all changes stay locally in your
              browser and never affect real teams.
            </>
          ) : (
            <>
              Connected to <strong className="mono">{state.settings.teamCode}</strong> ·{' '}
              {syncState.message}
            </>
          )}
        </p>

        <div className="field-grid">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onSwitchTeam}>
            <LogOut size={14} />
            {mode === 'demo' ? 'Join Real Team' : 'Switch Team'}
          </button>
          {mode === 'demo' ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onResetDemo}>
              <RotateCcw size={14} />
              Reset Demo
            </button>
          ) : (
            <button type="button" className="btn btn-keeper btn-sm" onClick={onOpenAdmin}>
              <ShieldCheck size={14} />
              {isAdmin ? 'Admin Portal' : 'Admin Login'}
            </button>
          )}
        </div>

        {showTeamSync && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="field-grid">
              <div className="field-group">
                <label className="field-label" htmlFor="input-team-name">
                  Team Name
                </label>
                <input
                  id="input-team-name"
                  className="input"
                  value={state.settings.teamName}
                  onChange={(e) => onUpdateSettings({ teamName: e.target.value })}
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="input-age-bracket">
                  Age Bracket
                </label>
                <input
                  id="input-age-bracket"
                  className="input"
                  placeholder="e.g. U12 / U13"
                  value={state.settings.ageBracket}
                  onChange={(e) => onUpdateSettings({ ageBracket: e.target.value })}
                />
              </div>
            </div>

            {mode === 'team' && (
              <div className="field-grid">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void onPullCloud()}
                >
                  <RefreshCw size={15} />
                  Pull Sync
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void onPushCloud()}
                >
                  <Cloud size={15} />
                  Push Sync
                </button>
              </div>
            )}

            <div className="divider" />

            <div className="field-grid">
              <button type="button" className="btn btn-ghost" onClick={handleExport}>
                <Download size={15} />
                Export JSON
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={15} />
                Import JSON
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json"
                style={{ display: 'none' }}
                onChange={(e) => void handleImportFile(e)}
              />
            </div>
            {importFeedback && <div className="text-muted">{importFeedback}</div>}
          </div>
        )}
      </section>
    </>
  );
}
